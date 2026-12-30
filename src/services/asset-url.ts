export type Platform = "windows" | "macos" | "linux" | "web";
export type ImageWidthPreset = 25 | 50 | 75 | null;

export const MIN_IMAGE_WIDTH_PERCENT = 15;
export const MAX_IMAGE_WIDTH_PERCENT = 100;
const SNAP_WIDTH_TARGETS = [25, 50, 75, 100] as const;

const EXTERNAL_PROTOCOL_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const IMAGE_WIDTH_FRAGMENT_RE = /#w=(\d{1,3})%?$/i;

/**
 * Parses an optional `#w=XX%` display width fragment from a Markdown image src.
 * Returns an integer in `15..=99`, or `null` when full width (`100%`) / absent / out of range.
 */
export function parseImageWidthPercent(rawSrc: string): number | null {
  const match = IMAGE_WIDTH_FRAGMENT_RE.exec(rawSrc.trim());
  if (!match) return null;
  const parsed = Number(match[1]);
  if (!Number.isInteger(parsed)) return null;
  if (parsed < MIN_IMAGE_WIDTH_PERCENT || parsed >= MAX_IMAGE_WIDTH_PERCENT) {
    return null;
  }
  return parsed;
}

/**
 * Sets or clears the `#w=XX%` display width fragment without mutating the underlying path.
 * Passing `null` or `>= 100` removes the fragment cleanly so 100% stays standard Markdown.
 */
export function setImageWidthPercent(rawSrc: string, width: number | null): string {
  const stripped = rawSrc.trim().replace(IMAGE_WIDTH_FRAGMENT_RE, "");
  if (!stripped || width === null || !Number.isFinite(width)) {
    return stripped;
  }
  const rounded = Math.round(width);
  if (rounded >= MAX_IMAGE_WIDTH_PERCENT) {
    return stripped;
  }
  const clamped = Math.max(MIN_IMAGE_WIDTH_PERCENT, Math.min(MAX_IMAGE_WIDTH_PERCENT - 1, rounded));
  return `${stripped}#w=${clamped}%`;
}

/**
 * Computes a clamped image width percentage (`15..=100`) from drag pixels relative to container width.
 * When `snap` (`Shift` held) is true, snaps cleanly to the nearest `25 / 50 / 75 / 100%` stop.
 */
export function computeDragWidthPercent(
  renderedWidthPx: number,
  containerWidthPx: number,
  snap: boolean,
): number {
  if (
    !Number.isFinite(renderedWidthPx) ||
    !Number.isFinite(containerWidthPx) ||
    containerWidthPx <= 0
  ) {
    return MAX_IMAGE_WIDTH_PERCENT;
  }
  const rawPct = Math.round((renderedWidthPx * 100) / containerWidthPx);
  const clamped = Math.max(MIN_IMAGE_WIDTH_PERCENT, Math.min(MAX_IMAGE_WIDTH_PERCENT, rawPct));
  if (!snap) {
    return clamped;
  }
  let nearest: number = SNAP_WIDTH_TARGETS[0];
  let bestDist = Math.abs(clamped - nearest);
  for (const stop of SNAP_WIDTH_TARGETS) {
    const dist = Math.abs(clamped - stop);
    if (dist < bestDist) {
      bestDist = dist;
      nearest = stop;
    }
  }
  return nearest;
}

export function isLocalAssetsImageSrc(rawSrc: string): boolean {
  if (!isRelativeAssetSrc(rawSrc)) return false;
  const normalized = normalizeRelativeAssetPath(rawSrc).toLowerCase();
  const segments = normalized.split("/");
  if (segments.length < 2) return false;
  return segments
    .slice(0, -1)
    .some((seg) => seg === "assets" || (seg.endsWith(".assets") && seg.length > ".assets".length));
}

export function isRootRelativeAssetSrc(src: string): boolean {
  const trimmed = src.trim();
  return trimmed.startsWith("/") && !trimmed.startsWith("//");
}

export function isRelativeAssetSrc(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed || trimmed.startsWith("#")) {
    return false;
  }
  return !EXTERNAL_PROTOCOL_RE.test(trimmed);
}

export function normalizeRelativeAssetPath(src: string): string {
  const trimmed = src.trim();
  // Strip optional URL query or fragment (e.g. `./assets/diagram.svg?v=2#dark`)
  const withoutSuffix = trimmed.split(/[?#]/, 1)[0] ?? "";
  const normalized = withoutSuffix.replace(/\\/g, "/");
  const withoutLeadingDot = normalized.replace(/^(?:\.\/)+/, "");
  return withoutLeadingDot.replace(/^\/+/, "");
}

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function encodePathSegments(path: string): string {
  return path
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(safeDecodeSegment(segment)))
    .join("/");
}

/**
 * Maps a Markdown-relative image path (e.g. `./assets/demo.png`) or site root-relative path
 * (e.g. `/images/arch.png` when `typora-root-url` provides `rootAssetToken`) into a
 * platform-correct `taut-img` custom protocol URL for WebView rendering.
 * The raw Markdown source is never modified.
 */
export function resolveAssetUrl(
  rawSrc: string,
  assetToken: string | null,
  platform: Platform,
  rootAssetToken?: string | null,
): string {
  const effectiveToken =
    isRootRelativeAssetSrc(rawSrc) && rootAssetToken ? rootAssetToken : assetToken;
  if (!effectiveToken || !isRelativeAssetSrc(rawSrc) || platform === "web") {
    return rawSrc;
  }

  const normalized = normalizeRelativeAssetPath(rawSrc);
  if (!normalized) {
    return rawSrc;
  }

  const encodedToken = encodeURIComponent(effectiveToken);
  const encodedPath = encodePathSegments(normalized);

  if (platform === "windows") {
    return `http://taut-img.localhost/${encodedToken}/${encodedPath}`;
  }

  return `taut-img://localhost/${encodedToken}/${encodedPath}`;
}

/**
 * Resolves every relative image URL inside an HTML `srcset` attribute
 * (e.g. `assets/dark.png` or `assets/a.png 1x, assets/a@2x.png 2x`) into
 * platform-specific `taut-img` URLs without mutating Markdown source.
 */
export function resolveSrcset(
  rawSrcset: string,
  assetToken: string | null,
  platform: Platform,
  rootAssetToken?: string | null,
): string {
  return rawSrcset
    .split(",")
    .map((candidate) => {
      const trimmed = candidate.trim();
      if (!trimmed) return "";
      const spaceIdx = trimmed.search(/\s/);
      if (spaceIdx === -1) {
        return resolveAssetUrl(trimmed, assetToken, platform, rootAssetToken);
      }
      const url = trimmed.slice(0, spaceIdx);
      const descriptor = trimmed.slice(spaceIdx);
      return `${resolveAssetUrl(url, assetToken, platform, rootAssetToken)}${descriptor}`;
    })
    .filter(Boolean)
    .join(", ");
}
