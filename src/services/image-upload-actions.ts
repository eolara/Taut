import type { TranslationKey } from "@/i18n";
import {
  isRelativeAssetSrc,
  parseImageWidthPercent,
  setImageWidthPercent,
} from "@/services/asset-url";
import {
  isTauriRuntime,
  savePastedImage,
  uploadImageBytes,
  uploadLocalImageToHost,
  type ImageUploadConfig,
} from "@/services/tauri-api";
import { useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { flushActiveWysiwygEditor } from "@/stores/wysiwyg-sync";

type TranslateFn = (key: TranslationKey, params?: Record<string, string | number>) => string;

export function buildCurrentImageUploadConfig(): ImageUploadConfig {
  const s = useSettingsStore.getState();
  return {
    provider: s.imageHostProvider,
    picgoEndpoint: s.picgoEndpoint,
    s3Endpoint: s.s3Endpoint,
    s3Region: s.s3Region,
    s3Bucket: s.s3Bucket,
    s3AccessKeyId: s.s3AccessKeyId,
    s3PublicBaseUrl: s.s3PublicBaseUrl,
    s3PathTemplate: s.s3PathTemplate,
    githubOwner: s.githubOwner,
    githubRepo: s.githubRepo,
    githubBranch: s.githubBranch,
    githubPathTemplate: s.githubPathTemplate,
    githubCustomDomain: s.githubCustomDomain,
  };
}

export function isImageHostEnabled(config: ImageUploadConfig): boolean {
  return config.provider !== "none";
}

export interface PastedImageResult {
  src: string | null;
  notice?: { kind: "info" | "success" | "error"; text: string };
}

/**
 * Handles pasted/dropped image bytes:
 * - If optional image hosting auto-upload is enabled, uploads remotely via Rust backend;
 * - If remote upload fails, automatically falls back to local asset persistence when the
 *   document is saved so the user NEVER loses a pasted screenshot.
 */
export async function handlePastedImagePersistence(params: {
  bytes: number[];
  ext: string;
  sourceTabId: string;
  docPath: string | null;
  t: TranslateFn;
  onStatus?: (msg: string) => void;
}): Promise<PastedImageResult> {
  const { bytes, ext, sourceTabId, docPath, t, onStatus } = params;
  const settings = useSettingsStore.getState();
  const config = buildCurrentImageUploadConfig();

  if (isTauriRuntime() && settings.imageAutoUpload && isImageHostEnabled(config)) {
    onStatus?.(t("image.uploadingNotice"));
    try {
      const url = await uploadImageBytes(bytes, ext, config);
      return {
        src: url,
        notice: { kind: "success", text: t("image.uploadSuccess") },
      };
    } catch (uploadErr) {
      const reason = uploadErr instanceof Error ? uploadErr.message : String(uploadErr);
      if (docPath) {
        try {
          const saved = await savePastedImage(docPath, bytes, ext, settings.imageSaveStrategy);
          useEditorStore.getState().setAssetToken(saved.assetToken, sourceTabId);
          return {
            src: saved.relativePath,
            notice: {
              kind: "error",
              text: t("image.uploadFallbackLocal", { reason }),
            },
          };
        } catch (localErr) {
          const localReason = localErr instanceof Error ? localErr.message : String(localErr);
          return {
            src: null,
            notice: { kind: "error", text: `${reason} (${localReason})` },
          };
        }
      }
      return {
        src: null,
        notice: { kind: "error", text: t("image.uploadFailed", { reason }) },
      };
    }
  }

  if (!docPath) {
    return {
      src: null,
      notice: { kind: "info", text: t("editor.imageNeedsSave") },
    };
  }

  try {
    const saved = await savePastedImage(docPath, bytes, ext, settings.imageSaveStrategy);
    useEditorStore.getState().setAssetToken(saved.assetToken, sourceTabId);
    return { src: saved.relativePath };
  } catch (err) {
    return {
      src: null,
      notice: { kind: "error", text: err instanceof Error ? err.message : String(err) },
    };
  }
}

/**
 * Uploads a single local relative image referenced in a saved document to the active image host,
 * preserving any `#w=XX%` display width fragment on the returned URL.
 */
export async function uploadSingleLocalImagePreservingWidth(
  docPath: string,
  rawSrc: string,
): Promise<string> {
  const config = buildCurrentImageUploadConfig();
  const widthPercent = parseImageWidthPercent(rawSrc);
  const remoteUrl = await uploadLocalImageToHost(docPath, rawSrc, config);
  return widthPercent !== null ? setImageWidthPercent(remoteUrl, widthPercent) : remoteUrl;
}

interface DestSpan {
  /** Start index of the destination substring within the line (including `<` if angle-bracketed). */
  start: number;
  /** Exclusive end index of the destination substring within the line (including `>` if angle-bracketed). */
  end: number;
  /** Unwrapped raw image destination (e.g. `./assets/shot(1).png#w=50%`). */
  rawSrc: string;
}

/**
 * Scans a single non-code Markdown line for inline Markdown image destinations (`![alt](dest)`)
 * supporting nested brackets in alt text (`![badge [v2]](./a.png)`), angle-bracket targets
 * (`<./my shot.png>`), and balanced parentheses inside filenames (`./assets/shot(1).png`).
 */
function scanInlineMarkdownImageSpans(line: string): DestSpan[] {
  const spans: DestSpan[] = [];
  const len = line.length;
  let i = 0;

  while (i + 3 < len) {
    if (line[i] === "!" && line[i + 1] === "[") {
      let j = i + 2;
      let bracketDepth = 1;
      while (j < len && bracketDepth > 0) {
        if (line[j] === "\\" && j + 1 < len) {
          j += 2;
          continue;
        }
        if (line[j] === "[") bracketDepth += 1;
        else if (line[j] === "]") bracketDepth -= 1;
        j += 1;
      }

      if (bracketDepth === 0 && j < len && line[j] === "(") {
        let k = j + 1;
        while (k < len && (line[k] === " " || line[k] === "\t")) {
          k += 1;
        }

        if (k < len && line[k] === "<") {
          const innerStart = k + 1;
          let end = innerStart;
          while (end < len && line[end] !== ">") {
            end += 1;
          }
          if (end < len && line[end] === ">") {
            const rawSrc = line.slice(innerStart, end).trim();
            if (rawSrc) {
              spans.push({ start: k, end: end + 1, rawSrc });
            }
            i = end + 1;
            continue;
          }
        } else {
          const start = k;
          let end = start;
          let parenDepth = 0;
          while (end < len) {
            const ch = line[end];
            if (ch === "\\" && end + 1 < len) {
              end += 2;
              continue;
            }
            if (ch === "(") {
              parenDepth += 1;
              end += 1;
              continue;
            }
            if (ch === ")") {
              if (parenDepth === 0) break;
              parenDepth -= 1;
              end += 1;
              continue;
            }
            if (parenDepth === 0 && (ch === " " || ch === "\t")) {
              break;
            }
            end += 1;
          }
          if (end > start) {
            const rawSrc = line.slice(start, end);
            spans.push({ start, end, rawSrc });
            i = end;
            continue;
          }
        }
      }
    }
    i += 1;
  }

  return spans;
}

const HTML_IMG_SRC_RE = /<img\b[^>]*?\bsrc\s*=\s*(["'])([^"']+)\1/gi;

/**
 * Extracts all local relative image destinations outside fenced code blocks,
 * covering both inline Markdown images (including nested brackets & balanced parentheses)
 * and Raw HTML `<img src="...">` elements.
 */
export function findLocalMarkdownImages(markdown: string): string[] {
  const seen = new Set<string>();
  const lines = markdown.split(/\r?\n/);
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (const line of lines) {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen) {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;

    for (const span of scanInlineMarkdownImageSpans(line)) {
      if (isRelativeAssetSrc(span.rawSrc)) {
        seen.add(span.rawSrc);
      }
    }

    HTML_IMG_SRC_RE.lastIndex = 0;
    let htmlMatch: RegExpExecArray | null;
    while ((htmlMatch = HTML_IMG_SRC_RE.exec(line)) !== null) {
      const rawSrc = htmlMatch[2].trim();
      if (isRelativeAssetSrc(rawSrc)) {
        seen.add(rawSrc);
      }
    }
  }

  return Array.from(seen);
}

/**
 * Replaces local Markdown and Raw HTML `<img>` image destinations outside fenced code blocks
 * using a resolved URL map.
 */
export function replaceLocalMarkdownImages(
  markdown: string,
  replacements: ReadonlyMap<string, string>,
): string {
  if (replacements.size === 0) return markdown;
  const lineEnding = markdown.includes("\r\n") ? "\r\n" : "\n";
  const lines = markdown.split(/\r?\n/);
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  const updated = lines.map((line) => {
    const fenceMatch = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen) {
        inFence = false;
      }
      return line;
    }
    if (inFence) return line;

    // 1. Replace Markdown inline image spans from right to left so offsets stay valid.
    const mdSpans = scanInlineMarkdownImageSpans(line);
    let nextLine = line;
    for (let idx = mdSpans.length - 1; idx >= 0; idx -= 1) {
      const span = mdSpans[idx];
      const nextUrl = replacements.get(span.rawSrc);
      if (!nextUrl) continue;
      nextLine = nextLine.slice(0, span.start) + nextUrl + nextLine.slice(span.end);
    }

    // 2. Replace Raw HTML `<img ... src="...">` attributes.
    nextLine = nextLine.replace(HTML_IMG_SRC_RE, (full, quote: string, rawSrc: string) => {
      const nextUrl = replacements.get(rawSrc.trim());
      if (!nextUrl) return full;
      const srcIdx = full.lastIndexOf(`${quote}${rawSrc}${quote}`);
      if (srcIdx < 0) return full;
      return `${full.slice(0, srcIdx)}${quote}${nextUrl}${quote}`;
    });

    return nextLine;
  });

  return updated.join(lineEnding);
}

export interface BatchUploadOutcome {
  uploadedCount: number;
  failedCount: number;
  firstError: string | null;
}

/**
 * Uploads every local relative image in the active document to the configured image host
 * and updates the editor content in place while preserving `#w=XX%` width fragments.
 */
export async function batchUploadActiveDocumentImages(): Promise<BatchUploadOutcome> {
  const flush = flushActiveWysiwygEditor(useEditorStore.getState().activeTabId);
  if (!flush.ok) {
    return { uploadedCount: 0, failedCount: 1, firstError: "Failed to sync pending editor edits" };
  }

  const state = useEditorStore.getState();
  const sourceTabId = state.activeTabId;
  const docPath = state.filePath;
  if (!docPath) {
    return { uploadedCount: 0, failedCount: 0, firstError: null };
  }

  const localImages = findLocalMarkdownImages(state.content);
  if (localImages.length === 0) {
    return { uploadedCount: 0, failedCount: 0, firstError: null };
  }

  const replacements = new Map<string, string>();
  let failedCount = 0;
  let firstError: string | null = null;

  for (const rawSrc of localImages) {
    try {
      const uploadedUrl = await uploadSingleLocalImagePreservingWidth(docPath, rawSrc);
      replacements.set(rawSrc, uploadedUrl);
    } catch (err) {
      failedCount += 1;
      if (!firstError) {
        firstError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  if (replacements.size > 0) {
    const latest = useEditorStore.getState();
    const targetTab = latest.tabs.find((tab) => tab.id === sourceTabId);
    if (targetTab) {
      const nextMarkdown = replaceLocalMarkdownImages(targetTab.content, replacements);
      if (nextMarkdown !== targetTab.content) {
        if (latest.activeTabId === sourceTabId) {
          latest.replaceContentWithReload(nextMarkdown);
        } else {
          latest.updateTabContent(sourceTabId, nextMarkdown);
        }
      }
    }
  }

  return {
    uploadedCount: replacements.size,
    failedCount,
    firstError,
  };
}
