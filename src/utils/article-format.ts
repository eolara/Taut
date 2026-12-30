/**
 * Splits a filename into its display stem and muted extension suffix
 * (e.g. `oxidedb_rust_tauri_2.md` -> `{ stem: "oxidedb_rust_tauri_2", ext: ".md" }`).
 */
export function splitFileNameAndExtension(fileName: string): { stem: string; ext: string } {
  const trimmed = fileName.trim();
  const dotIdx = trimmed.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) {
    return { stem: trimmed, ext: "" };
  }
  return {
    stem: trimmed.slice(0, dotIdx),
    ext: trimmed.slice(dotIdx),
  };
}

/**
 * Formats a file modification timestamp into Typora-style compact relative/short dates:
 * - `< 1 min`: Just now / 刚刚
 * - `< 1 hr`: X min ago / X 分钟前
 * - `< 24 hr`: X hr ago / X 小时前
 * - `1..6 days`: X days ago / X 天前
 * - Same calendar year: `Dec 22` / `12月22日`
 * - Earlier years: `YYYY-MM-DD`
 */
export function formatRelativeArticleDate(
  mtimeMs: number,
  locale: string,
  nowMs = Date.now(),
): string {
  if (!mtimeMs || mtimeMs <= 0) return "";
  const isZh = locale === "zh-CN";
  const diffMs = Math.max(0, nowMs - mtimeMs);
  const diffMin = Math.floor(diffMs / 60_000);
  const diffHr = Math.floor(diffMs / 3_600_000);
  const diffDay = Math.floor(diffMs / 86_400_000);

  if (diffMin < 1) {
    return isZh ? "刚刚" : "Just now";
  }
  if (diffMin < 60) {
    return isZh ? `${diffMin} 分钟前` : `${diffMin}m ago`;
  }
  if (diffHr < 24) {
    return isZh ? `${diffHr} 小时前` : `${diffHr}h ago`;
  }
  if (diffDay < 7) {
    if (isZh) return `${diffDay} 天前`;
    return diffDay === 1 ? "1 day ago" : `${diffDay} days ago`;
  }

  try {
    const d = new Date(mtimeMs);
    const now = new Date(nowMs);
    if (d.getFullYear() === now.getFullYear()) {
      return new Intl.DateTimeFormat(isZh ? "zh-CN" : "en-US", {
        month: "short",
        day: "numeric",
      }).format(d);
    }
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  } catch {
    return "";
  }
}
