import { isDarkBuiltinThemeId } from "@/services/theme-manager";

type MermaidApi = typeof import("mermaid").default;

let mermaidPromise: Promise<MermaidApi> | null = null;
let renderCounter = 0;

function isDarkActiveTheme(): boolean {
  if (typeof document === "undefined") return false;
  const theme = document.documentElement.dataset.theme ?? "";
  if (isDarkBuiltinThemeId(theme)) return true;
  if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
    return window.getComputedStyle(document.documentElement).colorScheme === "dark";
  }
  return false;
}

function readSafeCssColor(
  style: CSSStyleDeclaration | null,
  varName: string,
  fallback: string,
): string {
  const raw = style?.getPropertyValue(varName).trim() ?? "";
  if (/^(#[0-9a-f]{3,8}|rgba?\([^)]+\))$/i.test(raw)) {
    return raw;
  }
  return fallback;
}

export interface MermaidThemeConfig {
  theme: "base";
  themeVariables: Record<string, string | boolean>;
}

/**
 * Derives a cohesive Mermaid `base` palette directly from the active document CSS theme variables
 * so diagrams blend naturally with every built-in and custom user `.css` theme (and PDF light-paper).
 */
export function buildMermaidThemeConfig(): MermaidThemeConfig {
  const dark = isDarkActiveTheme();
  const style =
    typeof document !== "undefined" &&
    typeof window !== "undefined" &&
    typeof window.getComputedStyle === "function"
      ? window.getComputedStyle(document.documentElement)
      : null;

  const bg = readSafeCssColor(style, "--taut-bg", dark ? "#15181e" : "#ffffff");
  const bgSubtle = readSafeCssColor(style, "--taut-bg-subtle", dark ? "#1c2028" : "#f6f8fa");
  const codeBg = readSafeCssColor(style, "--taut-code-bg", dark ? "#202530" : "#f6f8fa");
  const text = readSafeCssColor(style, "--taut-text", dark ? "#e5e7eb" : "#1f2328");
  const textMuted = readSafeCssColor(style, "--taut-text-muted", dark ? "#9ca3af" : "#656d76");
  const border = readSafeCssColor(style, "--taut-border", dark ? "#2a2f3a" : "#d0d7de");
  const nodeBorder = readSafeCssColor(style, "--taut-blockquote-border", border);
  const accent = readSafeCssColor(style, "--taut-accent", dark ? "#60a5fa" : "#0969da");

  return {
    theme: "base",
    themeVariables: {
      darkMode: dark,
      background: bg,
      primaryColor: codeBg,
      primaryTextColor: text,
      primaryBorderColor: nodeBorder,
      secondaryColor: bgSubtle,
      secondaryTextColor: text,
      secondaryBorderColor: border,
      tertiaryColor: bg,
      tertiaryTextColor: text,
      tertiaryBorderColor: border,
      mainBkg: codeBg,
      nodeBorder,
      clusterBkg: bgSubtle,
      clusterBorder: border,
      lineColor: textMuted,
      textColor: text,
      edgeLabelBackground: bg,
      actorBkg: codeBg,
      actorBorder: nodeBorder,
      actorTextColor: text,
      signalColor: textMuted,
      signalTextColor: text,
      activeTaskBkgColor: accent,
      activeTaskBorderColor: accent,
      fontFamily:
        '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    },
  };
}

/**
 * Dynamically imports Mermaid.js on first `mermaid` fenced code block,
 * strictly enforcing `securityLevel: "strict"` to prevent SVG XSS escalation.
 */
export async function renderMermaidSvg(source: string): Promise<string> {
  if (!mermaidPromise) {
    mermaidPromise = import("mermaid").then((mod) => mod.default);
  }
  const mermaid = await mermaidPromise;
  const { theme, themeVariables } = buildMermaidThemeConfig();
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme,
    themeVariables,
  });

  const id = `taut-mermaid-${++renderCounter}`;
  const { svg } = await mermaid.render(id, source);
  return svg;
}
