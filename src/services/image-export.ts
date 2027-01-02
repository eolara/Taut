/**
 * Lazy-loaded high-DPI PNG long-image renderer & single Mermaid / Math block SVG/PNG exporter.
 * Imported dynamically only when the user invokes an image/SVG export so cold-start bundle size stays untouched.
 */

export interface SerializedSvgResult {
  svg: string;
  width: number;
  height: number;
}

export interface RenderedPngResult {
  bytes: Uint8Array;
  blob: Blob;
  width: number;
  height: number;
  pixelWidth: number;
  pixelHeight: number;
  scale: number;
  fallbackImageCount: number;
}

const FONT_DATA_URI_CACHE = new Map<string, string>();
const MAX_CANVAS_DIMENSION = 16_000;
const MAX_CANVAS_AREA = 64_000_000; // ~256 MB RGBA ceiling across WebView2 / WKWebView / Chromium

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function guessFontMime(pathname: string): string {
  const lower = pathname.toLowerCase();
  if (lower.endsWith(".woff2")) return "font/woff2";
  if (lower.endsWith(".woff")) return "font/woff";
  if (lower.endsWith(".ttf")) return "font/ttf";
  if (lower.endsWith(".otf")) return "font/otf";
  return "application/octet-stream";
}

function escapeCdata(css: string): string {
  return css.replace(/\]\]>/g, "]]]]><![CDATA[>");
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Inlines same-origin font assets (such as bundled KaTeX `.woff2` files) into CSS `@font-face` rules
 * as base64 `data:` URIs so isolated `<svg><foreignObject>` exports preserve authentic math typography.
 */
export async function inlineSameOriginFontUrlsInCss(css: string): Promise<string> {
  if (!css || typeof window === "undefined" || typeof fetch !== "function") {
    return css;
  }

  const fontUrlRe = /url\(\s*(['"]?)([^'")]+?\.(?:woff2|woff|ttf|otf)(?:\?[^'")]+)?)\1\s*\)/gi;
  const matches = Array.from(css.matchAll(fontUrlRe));
  if (matches.length === 0) {
    return css;
  }

  const replacements = new Map<string, string>();
  await Promise.all(
    matches.map(async (match) => {
      const rawUrl = match[2];
      if (!rawUrl || rawUrl.startsWith("data:") || replacements.has(rawUrl)) {
        return;
      }

      let resolved: URL;
      try {
        resolved = new URL(rawUrl, window.location.href);
      } catch {
        return;
      }
      if (resolved.origin !== window.location.origin) {
        return;
      }

      const cached = FONT_DATA_URI_CACHE.get(resolved.href);
      if (cached) {
        replacements.set(rawUrl, cached);
        return;
      }

      try {
        const res = await fetch(resolved.href);
        if (!res.ok) return;
        const buf = await res.arrayBuffer();
        const mime = guessFontMime(resolved.pathname);
        const dataUri = `data:${mime};base64,${arrayBufferToBase64(buf)}`;
        FONT_DATA_URI_CACHE.set(resolved.href, dataUri);
        replacements.set(rawUrl, dataUri);
      } catch {
        // Best-effort font inlining: keep fallback font if unreachable.
      }
    }),
  );

  if (replacements.size === 0) {
    return css;
  }

  return css.replace(fontUrlRe, (full, _quote, rawUrl: string) => {
    const dataUri = replacements.get(rawUrl);
    return dataUri ? `url("${dataUri}")` : full;
  });
}

function tryImageElementToDataUrl(img: HTMLImageElement): string | null {
  if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
    return null;
  }
  try {
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

async function fetchUrlAsDataUri(url: string): Promise<string | null> {
  if (typeof fetch !== "function") return null;
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    const buf = await blob.arrayBuffer();
    const mime = blob.type || "image/png";
    return `data:${mime};base64,${arrayBufferToBase64(buf)}`;
  } catch {
    return null;
  }
}

/**
 * Ensures every `<img>` inside a cloned DOM tree uses a safe inline `data:` URI (or a clean
 * fallback label if unreachable/cross-origin) so `<svg><foreignObject>` never taints `<canvas>`.
 * Returns the number of images that had to be downgraded to a text placeholder.
 */
async function sanitizeForeignObjectImages(root: HTMLElement): Promise<number> {
  // Remove `<picture><source>` elements so browsers rely strictly on the sanitized `<img>` src.
  root.querySelectorAll("picture > source").forEach((source) => source.remove());

  let fallbackCount = 0;
  const images = Array.from(root.querySelectorAll<HTMLImageElement>("img"));
  await Promise.all(
    images.map(async (img) => {
      const src = img.getAttribute("src")?.trim() ?? "";
      img.removeAttribute("srcset");
      img.removeAttribute("loading");
      img.removeAttribute("decoding");
      if (src.startsWith("data:")) {
        return;
      }

      const inlineFromCanvas = tryImageElementToDataUrl(img);
      if (inlineFromCanvas) {
        img.setAttribute("src", inlineFromCanvas);
        return;
      }

      if (src && !src.startsWith("javascript:")) {
        const fetched = await fetchUrlAsDataUri(src);
        if (fetched) {
          img.setAttribute("src", fetched);
          return;
        }
      }

      // Prevent cross-origin image from failing or tainting the exported canvas.
      fallbackCount += 1;
      const fallback = document.createElement("span");
      fallback.textContent = img.alt ? `[${img.alt}]` : "[Image]";
      fallback.setAttribute(
        "style",
        "display:inline-block;padding:2px 8px;border:1px solid currentColor;border-radius:4px;opacity:0.65;font-size:0.85em;",
      );
      img.replaceWith(fallback);
    }),
  );
  return fallbackCount;
}

/**
 * Computes a safe HiDPI rasterization scale that respects browser `<canvas>` dimension & memory limits.
 */
export function resolveSafeRasterScale(width: number, height: number, requestedScale = 2): number {
  const safeW = Math.max(1, width);
  const safeH = Math.max(1, height);
  let scale = Math.max(1, requestedScale);
  if (safeW * scale > MAX_CANVAS_DIMENSION) {
    scale = Math.min(scale, MAX_CANVAS_DIMENSION / safeW);
  }
  if (safeH * scale > MAX_CANVAS_DIMENSION) {
    scale = Math.min(scale, MAX_CANVAS_DIMENSION / safeH);
  }
  if (safeW * safeH * scale * scale > MAX_CANVAS_AREA) {
    scale = Math.min(scale, Math.sqrt(MAX_CANVAS_AREA / (safeW * safeH)));
  }
  return Math.max(0.5, Math.round(scale * 100) / 100);
}

/**
 * Extracts a standalone, self-contained SVG from a rendered Mermaid diagram block
 * with explicit dimensions, XML namespaces, and a theme-matched backdrop rectangle.
 */
export function serializeMermaidBlockSvg(
  blockEl: HTMLElement,
  options?: { backgroundColor?: string; padding?: number },
): SerializedSvgResult | null {
  const svgEl = blockEl.querySelector<SVGSVGElement>(".taut-mermaid-preview svg");
  if (!svgEl) {
    return null;
  }

  const padding = options?.padding ?? 16;
  const computedRoot = window.getComputedStyle(document.documentElement);
  const backgroundColor =
    options?.backgroundColor ?? (computedRoot.getPropertyValue("--taut-bg").trim() || "#ffffff");

  let minX = 0;
  let minY = 0;
  let vbW = 0;
  let vbH = 0;

  const rawViewBox = svgEl.getAttribute("viewBox")?.trim();
  if (rawViewBox) {
    const parts = rawViewBox.split(/[\s,]+/).map(Number);
    if (
      parts.length === 4 &&
      parts.every((n) => Number.isFinite(n)) &&
      parts[2] > 0 &&
      parts[3] > 0
    ) {
      [minX, minY, vbW, vbH] = parts;
    }
  }

  if (vbW <= 0 || vbH <= 0) {
    const rect = svgEl.getBoundingClientRect();
    vbW = rect.width || Number(svgEl.getAttribute("width")) || 480;
    vbH = rect.height || Number(svgEl.getAttribute("height")) || 260;
  }

  const totalW = Math.ceil(vbW + padding * 2);
  const totalH = Math.ceil(vbH + padding * 2);

  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("xmlns:xlink", "http://www.w3.org/1999/xlink");
  clone.setAttribute("viewBox", `${minX - padding} ${minY - padding} ${totalW} ${totalH}`);
  clone.setAttribute("width", String(totalW));
  clone.setAttribute("height", String(totalH));
  clone.style.maxWidth = "none";
  clone.style.backgroundColor = backgroundColor;

  // Insert solid theme backdrop behind diagram graphics so standalone SVGs stay legible everywhere.
  const bgRect = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  bgRect.setAttribute("x", String(minX - padding));
  bgRect.setAttribute("y", String(minY - padding));
  bgRect.setAttribute("width", String(totalW));
  bgRect.setAttribute("height", String(totalH));
  bgRect.setAttribute("rx", "8");
  bgRect.setAttribute("fill", backgroundColor);

  const insertBeforeNode = Array.from(clone.childNodes).find(
    (child) =>
      child.nodeType === Node.ELEMENT_NODE &&
      !["defs", "style", "title", "desc"].includes((child as Element).tagName.toLowerCase()),
  );
  clone.insertBefore(bgRect, insertBeforeNode ?? clone.firstChild);

  const serialized = new XMLSerializer().serializeToString(clone);
  const svg = serialized.startsWith("<?xml")
    ? serialized
    : `<?xml version="1.0" encoding="UTF-8"?>\n${serialized}`;

  return { svg, width: totalW, height: totalH };
}

/**
 * Extracts a standalone, self-contained SVG from a rendered KaTeX math block,
 * embedding same-origin KaTeX fonts as data URIs so math glyphs stay vector-crisp.
 */
export async function serializeMathBlockSvg(
  blockEl: HTMLElement,
  options?: {
    backgroundColor?: string;
    textColor?: string;
    katexCss?: string;
    paddingX?: number;
    paddingY?: number;
  },
): Promise<SerializedSvgResult | null> {
  const preview = blockEl.querySelector<HTMLElement>(".taut-math-block-preview");
  if (!preview) {
    return null;
  }

  const mathEl =
    preview.querySelector<HTMLElement>(".katex-display") ??
    preview.querySelector<HTMLElement>(".katex") ??
    preview;
  if (!mathEl.textContent?.trim()) {
    return null;
  }

  const paddingX = options?.paddingX ?? 24;
  const paddingY = options?.paddingY ?? 18;
  const computedRoot = window.getComputedStyle(document.documentElement);
  const backgroundColor =
    options?.backgroundColor ?? (computedRoot.getPropertyValue("--taut-bg").trim() || "#ffffff");
  const textColor =
    options?.textColor ?? (computedRoot.getPropertyValue("--taut-text").trim() || "#1f2328");

  const measureTarget = preview.querySelector<HTMLElement>(".katex") ?? mathEl;
  const katexHtml = preview.querySelector<HTMLElement>(".katex-html");
  let innerW = 0;
  let innerH = 0;
  if (katexHtml && katexHtml.children.length > 0) {
    let minLeft = Infinity;
    let maxRight = -Infinity;
    let minTop = Infinity;
    let maxBottom = -Infinity;
    for (const child of Array.from(katexHtml.children)) {
      const r = child.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      minLeft = Math.min(minLeft, r.left);
      maxRight = Math.max(maxRight, r.right);
      minTop = Math.min(minTop, r.top);
      maxBottom = Math.max(maxBottom, r.bottom);
    }
    if (Number.isFinite(minLeft) && maxRight > minLeft) {
      innerW = Math.ceil(maxRight - minLeft);
      innerH = Math.ceil(maxBottom - minTop);
    }
  }
  if (innerW <= 0 || innerH <= 0) {
    const rect = measureTarget.getBoundingClientRect();
    innerW = Math.max(80, Math.ceil(rect.width || 240));
    innerH = Math.max(32, Math.ceil(rect.height || 48));
  }
  const totalW = Math.max(80, innerW) + paddingX * 2;
  const totalH = Math.max(32, innerH) + paddingY * 2;

  const clone = mathEl.cloneNode(true) as HTMLElement;
  clone.querySelectorAll(".katex-mathml").forEach((el) => el.remove());

  const xhtmlWrapper = document.createElementNS("http://www.w3.org/1999/xhtml", "div");
  xhtmlWrapper.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
  xhtmlWrapper.setAttribute(
    "style",
    `display:flex;align-items:center;justify-content:center;width:${totalW}px;height:${totalH}px;padding:${paddingY}px ${paddingX}px;box-sizing:border-box;color:${textColor};background:${backgroundColor};font-size:18px;`,
  );
  xhtmlWrapper.appendChild(clone);

  const inlinedKatexCss = await inlineSameOriginFontUrlsInCss(options?.katexCss ?? "");
  const styleText = escapeCdata(
    `.katex-display{margin:0!important;display:block;text-align:center;}.katex{font:normal 1.15em KaTeX_Main,"Times New Roman",serif;line-height:1.2;color:${textColor};}.katex-mathml{display:none!important;}\n${inlinedKatexCss}`,
  );
  const serializedInner = new XMLSerializer().serializeToString(xhtmlWrapper);

  const svg = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}" viewBox="0 0 ${totalW} ${totalH}">`,
    `<rect width="${totalW}" height="${totalH}" rx="8" fill="${escapeXmlAttr(backgroundColor)}" />`,
    `<foreignObject x="0" y="0" width="${totalW}" height="${totalH}">`,
    `<style xmlns="http://www.w3.org/1999/xhtml"><![CDATA[${styleText}]]></style>`,
    serializedInner,
    "</foreignObject>",
    "</svg>",
  ].join("\n");

  return { svg, width: totalW, height: totalH };
}

function buildLongImageBaseCss(params: {
  themeCss: string;
  width: number;
  height?: number;
  paddingX: number;
  paddingY: number;
  backgroundColor: string;
  textColor: string;
}): string {
  const heightRule =
    params.height !== undefined ? `height:${params.height}px;min-height:0;` : "height:auto;";
  return `*{box-sizing:border-box;}
.taut-png-canvas{margin:0;padding:${params.paddingY}px ${params.paddingX}px;width:${params.width}px;${heightRule}background:${params.backgroundColor};color:${params.textColor};font-family:var(--taut-font-sans,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif);line-height:1.75;}
.taut-export-article{width:100%;margin:0 auto;}
.taut-export-article .ProseMirror{min-height:0!important;height:auto!important;padding:0!important;margin:0!important;}
.taut-export-article .ProseMirror p,.taut-export-article .ProseMirror ul,.taut-export-article .ProseMirror ol,.taut-export-article .ProseMirror pre,.taut-export-article .ProseMirror blockquote,.taut-export-article .ProseMirror table{margin:0.75em 0;}
.taut-export-article .ProseMirror h1,.taut-export-article .ProseMirror h2,.taut-export-article .ProseMirror h3,.taut-export-article .ProseMirror h4,.taut-export-article .ProseMirror h5,.taut-export-article .ProseMirror h6{margin:1.25em 0 0.55em;line-height:1.35;}
.taut-export-article .ProseMirror .taut-mermaid-preview{display:flex;justify-content:center;margin:0.9em 0;}
.taut-export-article .ProseMirror .taut-math-block-preview{margin:0.9em 0;text-align:center;}
.taut-export-article .ProseMirror .taut-code-block,.taut-export-article .ProseMirror .taut-code-block-editor,.taut-export-article .ProseMirror .taut-mermaid-preview,.taut-export-article .ProseMirror .taut-math-block{content-visibility:visible!important;}
.taut-export-article .ProseMirror>:first-child{margin-top:0!important;}
.taut-export-article .ProseMirror>:last-child{margin-bottom:0!important;}
${params.themeCss}`;
}

/**
 * Builds a self-contained SVG wrapper around a cleaned document HTML fragment so it can
 * be rasterized cleanly at `@2x` without external resource dependencies.
 */
export function buildLongImageSvgMarkup(params: {
  serializedArticleXhtml: string;
  themeCss: string;
  width: number;
  height: number;
  paddingX: number;
  paddingY: number;
  backgroundColor: string;
  textColor: string;
}): string {
  const {
    serializedArticleXhtml,
    themeCss,
    width,
    height,
    paddingX,
    paddingY,
    backgroundColor,
    textColor,
  } = params;

  const fullCss = escapeCdata(
    buildLongImageBaseCss({
      themeCss,
      width,
      height,
      paddingX,
      paddingY,
      backgroundColor,
      textColor,
    }),
  );

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="${width}" height="${height}" fill="${escapeXmlAttr(backgroundColor)}" />`,
    `<foreignObject x="0" y="0" width="${width}" height="${height}">`,
    `<div xmlns="http://www.w3.org/1999/xhtml" class="taut-png-canvas">`,
    `<style><![CDATA[${fullCss}]]></style>`,
    serializedArticleXhtml,
    "</div>",
    "</foreignObject>",
    "</svg>",
  ].join("\n");
}

/**
 * Rasterizes standalone SVG markup to a HiDPI PNG `Blob` and `Uint8Array` via `<canvas>`.
 */
export async function rasterizeSvgToPng(
  svgMarkup: string,
  width: number,
  height: number,
  options?: { scale?: number; backgroundColor?: string },
): Promise<RenderedPngResult> {
  const safeW = Math.max(1, Math.ceil(width));
  const safeH = Math.max(1, Math.ceil(height));
  const scale = resolveSafeRasterScale(safeW, safeH, options?.scale ?? 2);
  const pixelWidth = Math.max(1, Math.round(safeW * scale));
  const pixelHeight = Math.max(1, Math.round(safeH * scale));

  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.decoding = "sync";
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Failed to rasterize SVG image for PNG export"));
    el.src = dataUrl;
  });

  const canvas = document.createElement("canvas");
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D canvas context unavailable for PNG export");
  }

  if (options?.backgroundColor) {
    ctx.fillStyle = options.backgroundColor;
    ctx.fillRect(0, 0, pixelWidth, pixelHeight);
  }
  ctx.scale(scale, scale);
  ctx.drawImage(img, 0, 0, safeW, safeH);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) {
        resolve(result);
      } else {
        reject(new Error("Canvas failed to encode PNG image"));
      }
    }, "image/png");
  });

  const bytes = new Uint8Array(await blob.arrayBuffer());
  return {
    bytes,
    blob,
    width: safeW,
    height: safeH,
    pixelWidth,
    pixelHeight,
    scale,
    fallbackImageCount: 0,
  };
}

/**
 * Renders cleaned document HTML + theme CSS into a crisp `@2x` PNG long image.
 * Measures exact content height inside an isolated Shadow DOM using the exact same stylesheet
 * embedded in the SVG `<foreignObject>`, preventing outer editor rules (`min-height: calc(100vh...)`)
 * from inflating bottom whitespace on short documents.
 */
export async function renderDocumentHtmlToLongPng(options: {
  htmlBody: string;
  themeCss: string;
  backgroundColor: string;
  textColor: string;
  contentWidthPx?: number;
  paddingX?: number;
  paddingY?: number;
  scale?: number;
}): Promise<RenderedPngResult> {
  const contentWidthPx = options.contentWidthPx ?? 800;
  const paddingX = options.paddingX ?? 44;
  const paddingY = options.paddingY ?? 48;
  const totalW = contentWidthPx + paddingX * 2;

  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.position = "fixed";
  host.style.left = "-99999px";
  host.style.top = "0";
  host.style.width = `${totalW}px`;
  host.style.visibility = "hidden";
  host.style.pointerEvents = "none";

  // Isolate offscreen layout from global app CSS (Tailwind Preflight + `.taut-editor` rules)
  // so measured height matches `<svg><foreignObject>` rendering to the pixel.
  const mountRoot: ShadowRoot | HTMLElement =
    typeof host.attachShadow === "function" ? host.attachShadow({ mode: "open" }) : host;

  const canvasDiv = document.createElement("div");
  canvasDiv.className = "taut-png-canvas";

  const styleEl = document.createElement("style");
  styleEl.textContent = buildLongImageBaseCss({
    themeCss: options.themeCss,
    width: totalW,
    paddingX,
    paddingY,
    backgroundColor: options.backgroundColor,
    textColor: options.textColor,
  });
  canvasDiv.appendChild(styleEl);

  const article = document.createElement("article");
  article.className = "taut-export-article taut-editor";
  const prose = document.createElement("div");
  prose.className = "ProseMirror";
  prose.innerHTML = options.htmlBody;
  // Drop trailing blank ProseMirror cursor paragraphs so short documents have balanced bottom padding.
  while (
    prose.lastElementChild?.tagName === "P" &&
    !prose.lastElementChild.textContent?.trim() &&
    !prose.lastElementChild.querySelector("img, svg, canvas, hr, table")
  ) {
    prose.lastElementChild.remove();
  }
  article.appendChild(prose);
  canvasDiv.appendChild(article);
  mountRoot.appendChild(canvasDiv);

  document.body.appendChild(host);
  try {
    const fallbackImageCount = await sanitizeForeignObjectImages(article);
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );

    // Measure exact visual bottom edge of last visible child to avoid stray margin/height bloat.
    const proseRect = prose.getBoundingClientRect();
    let maxChildBottom = proseRect.top;
    for (const child of Array.from(prose.children)) {
      const r = child.getBoundingClientRect();
      if (r.height > 0 || r.width > 0) {
        maxChildBottom = Math.max(maxChildBottom, r.bottom);
      }
    }
    const tightChildHeight = maxChildBottom > proseRect.top ? maxChildBottom - proseRect.top : 0;
    const contentHeight =
      tightChildHeight > 0
        ? Math.max(tightChildHeight, proseRect.height)
        : Math.max(prose.scrollHeight, proseRect.height);
    const measuredHeight = Math.max(120, Math.ceil(contentHeight + paddingY * 2));

    const inlinedCss = await inlineSameOriginFontUrlsInCss(options.themeCss);
    const serializedArticleXhtml = new XMLSerializer().serializeToString(article);
    const svgMarkup = buildLongImageSvgMarkup({
      serializedArticleXhtml,
      themeCss: inlinedCss,
      width: totalW,
      height: measuredHeight,
      paddingX,
      paddingY,
      backgroundColor: options.backgroundColor,
      textColor: options.textColor,
    });

    const rendered = await rasterizeSvgToPng(svgMarkup, totalW, measuredHeight, {
      scale: options.scale ?? 2,
      backgroundColor: options.backgroundColor,
    });
    return { ...rendered, fallbackImageCount };
  } finally {
    host.remove();
  }
}

/**
 * Copies a PNG `Blob` directly to the OS clipboard for instant paste into Feishu, WeChat, or PPT.
 */
export async function copyPngBlobToClipboard(blob: Blob): Promise<void> {
  if (
    typeof navigator === "undefined" ||
    !navigator.clipboard?.write ||
    typeof ClipboardItem === "undefined"
  ) {
    throw new Error("Image clipboard write is not supported in this environment");
  }
  await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
}

/**
 * Triggers a standard browser file download in non-Tauri web preview fallback mode.
 */
export function triggerBrowserDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
