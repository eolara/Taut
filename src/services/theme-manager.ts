import { readThemeCss } from "@/services/tauri-api";

export type BuiltinThemeId =
  "github" | "lapis" | "academic" | "newsprint" | "taut-dark" | "nord" | "charcoal";

export const DEFAULT_THEME_ID: BuiltinThemeId = "github";
export const DEFAULT_LIGHT_THEME_ID: BuiltinThemeId = "github";
export const DEFAULT_DARK_THEME_ID: BuiltinThemeId = "nord";

export type EditorFontPreset = "theme" | "sans" | "serif" | "lxgw";
export type EditorMonoPreset = "default" | "jetbrains" | "cascadia" | "fira" | "system";

const EDITOR_FONT_STACKS: Readonly<Record<EditorFontPreset, string | null>> = {
  theme: null,
  sans: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif',
  serif:
    '"Source Serif 4", "Source Han Serif SC", "Noto Serif CJK SC", "Songti SC", Georgia, "Times New Roman", serif',
  lxgw: '"LXGW WenKai", "LXGW WenKai Screen", "Kaiti SC", "STKaiti", "PingFang SC", "Microsoft YaHei", sans-serif',
};

const MONO_CJK_FALLBACK = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", monospace';

const EDITOR_MONO_STACKS: Readonly<Record<EditorMonoPreset, string | null>> = {
  default: null,
  jetbrains: `"JetBrains Mono", Consolas, ${MONO_CJK_FALLBACK}`,
  cascadia: `"Cascadia Code", "Cascadia Mono", Consolas, ${MONO_CJK_FALLBACK}`,
  fira: `"Fira Code", Consolas, ${MONO_CJK_FALLBACK}`,
  system: `ui-monospace, "SF Mono", Menlo, Consolas, ${MONO_CJK_FALLBACK}`,
};

export function sanitizeFontFamilySetting(raw: string): string {
  return raw
    .replace(/[{};<>\\"'`\r\n]/g, "")
    .trim()
    .slice(0, 80);
}

export function resolveEditorFontFamilyCss(setting: string): string | null {
  const cleaned = sanitizeFontFamilySetting(setting);
  if (!cleaned || cleaned === "theme") return null;
  if (cleaned in EDITOR_FONT_STACKS) {
    return EDITOR_FONT_STACKS[cleaned as EditorFontPreset];
  }
  return `"${cleaned}", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif`;
}

export function resolveEditorMonoFamilyCss(setting: string): string | null {
  const cleaned = sanitizeFontFamilySetting(setting);
  if (!cleaned || cleaned === "default") return null;
  if (cleaned in EDITOR_MONO_STACKS) {
    return EDITOR_MONO_STACKS[cleaned as EditorMonoPreset];
  }
  return `"${cleaned}", Consolas, ${MONO_CJK_FALLBACK}`;
}

export type ThemeAppearanceGroup = "light" | "dark";

export interface BuiltinThemeOption {
  id: BuiltinThemeId;
  group: ThemeAppearanceGroup;
  previewBg: string;
  previewSurface: string;
  previewCodeBg: string;
  previewBorder: string;
  previewText: string;
  previewMuted: string;
  previewAccent: string;
  previewSerif?: boolean;
}

export const BUILTIN_THEMES: readonly BuiltinThemeOption[] = [
  {
    id: "github",
    group: "light",
    previewBg: "#ffffff",
    previewSurface: "#f6f8fa",
    previewCodeBg: "#f6f8fa",
    previewBorder: "#d0d7de",
    previewText: "#1f2328",
    previewMuted: "#656d76",
    previewAccent: "#0969da",
  },
  {
    id: "lapis",
    group: "light",
    previewBg: "#fdfdfe",
    previewSurface: "#f4f7fb",
    previewCodeBg: "#f3f6fb",
    previewBorder: "#dce4f0",
    previewText: "#2c3545",
    previewMuted: "#64748b",
    previewAccent: "#4870ac",
  },
  {
    id: "academic",
    group: "light",
    previewBg: "#fcfcfa",
    previewSurface: "#f4f3ee",
    previewCodeBg: "#f5f4f0",
    previewBorder: "#d6d3cb",
    previewText: "#1c1e21",
    previewMuted: "#5a6069",
    previewAccent: "#1e3a8a",
    previewSerif: true,
  },
  {
    id: "newsprint",
    group: "light",
    previewBg: "#f6f3ec",
    previewSurface: "#ede8dd",
    previewCodeBg: "#ebe5d8",
    previewBorder: "#dad2c3",
    previewText: "#2c2824",
    previewMuted: "#6e6559",
    previewAccent: "#9a3412",
    previewSerif: true,
  },
  {
    id: "taut-dark",
    group: "dark",
    previewBg: "#15181e",
    previewSurface: "#1b1f27",
    previewCodeBg: "#1e242e",
    previewBorder: "#2a313d",
    previewText: "#dce3ec",
    previewMuted: "#8b96a8",
    previewAccent: "#60a5fa",
  },
  {
    id: "nord",
    group: "dark",
    previewBg: "#2e3440",
    previewSurface: "#353c4a",
    previewCodeBg: "#272c36",
    previewBorder: "#434c5e",
    previewText: "#d8dee9",
    previewMuted: "#9aa5b8",
    previewAccent: "#88c0d0",
  },
  {
    id: "charcoal",
    group: "dark",
    previewBg: "#1c1b19",
    previewSurface: "#23211e",
    previewCodeBg: "#272420",
    previewBorder: "#36322c",
    previewText: "#e6e1d8",
    previewMuted: "#9f9689",
    previewAccent: "#e09f5a",
  },
] as const;

const BUILTIN_THEME_ID_SET = new Set<string>(BUILTIN_THEMES.map((t) => t.id));
const LIGHT_BUILTIN_THEME_ID_SET = new Set<string>(
  BUILTIN_THEMES.filter((t) => t.group === "light").map((t) => t.id),
);
const DARK_BUILTIN_THEME_ID_SET = new Set<string>(
  BUILTIN_THEMES.filter((t) => t.group === "dark").map((t) => t.id),
);

const LAZY_THEME_LOADERS: Partial<Record<BuiltinThemeId, () => Promise<unknown>>> = {
  lapis: () => import("@/themes/lapis.css"),
  academic: () => import("@/themes/academic.css"),
  nord: () => import("@/themes/nord.css"),
  charcoal: () => import("@/themes/charcoal.css"),
};

const loadedLazyThemes = new Set<BuiltinThemeId>();
const USER_THEME_STYLE_ID = "taut-user-theme-style";

/**
 * Normalizes legacy persisted theme IDs (the previous `taut-light` default was unified into `github`).
 */
export function normalizeThemeId(id: string): string {
  return id === "taut-light" ? DEFAULT_THEME_ID : id;
}

export function isBuiltinThemeId(id: string): id is BuiltinThemeId {
  return BUILTIN_THEME_ID_SET.has(id);
}

export function isLightBuiltinThemeId(id: string | undefined | null): boolean {
  return typeof id === "string" && LIGHT_BUILTIN_THEME_ID_SET.has(id);
}

export function isDarkBuiltinThemeId(id: string | undefined | null): boolean {
  return typeof id === "string" && DARK_BUILTIN_THEME_ID_SET.has(id);
}

export function detectSystemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function resolveEffectiveThemeId(params: {
  themeId: string;
  followSystemTheme: boolean;
  lightThemeId: string;
  darkThemeId: string;
  systemPrefersDark?: boolean;
}): string {
  if (!params.followSystemTheme) {
    return normalizeThemeId(params.themeId);
  }
  const prefersDark = params.systemPrefersDark ?? detectSystemPrefersDark();
  const chosen = prefersDark ? params.darkThemeId : params.lightThemeId;
  return normalizeThemeId(chosen || (prefersDark ? DEFAULT_DARK_THEME_ID : DEFAULT_LIGHT_THEME_ID));
}

async function ensureBuiltinThemeCssLoaded(themeId: BuiltinThemeId): Promise<void> {
  if (loadedLazyThemes.has(themeId)) {
    return;
  }
  const loader = LAZY_THEME_LOADERS[themeId];
  if (!loader) {
    return;
  }
  await loader();
  loadedLazyThemes.add(themeId);
}

function getOrCreateUserStyleElement(): HTMLStyleElement | null {
  if (typeof document === "undefined") {
    return null;
  }
  let el = document.getElementById(USER_THEME_STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = USER_THEME_STYLE_ID;
    document.head.appendChild(el);
  }
  return el;
}

function notifyThemeChanged(themeId: string) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("taut:theme-changed", { detail: { themeId } }));
  }
}

/**
 * Applies either a built-in theme (`github` default, plus on-demand CSS loading for extra themes)
 * or dynamically loads a custom CSS file from the user's `themes/` config folder.
 */
export async function applyActiveTheme(rawThemeId: string): Promise<void> {
  if (typeof document === "undefined") {
    return;
  }

  const themeId = normalizeThemeId(rawThemeId);
  const styleEl = getOrCreateUserStyleElement();

  if (isBuiltinThemeId(themeId)) {
    await ensureBuiltinThemeCssLoaded(themeId);
    document.documentElement.dataset.theme = themeId;
    if (styleEl) {
      styleEl.textContent = "";
    }
    notifyThemeChanged(themeId);
    return;
  }

  if (themeId.startsWith("custom:")) {
    const fileName = themeId.slice("custom:".length);
    document.documentElement.dataset.theme = DEFAULT_THEME_ID;
    try {
      const css = await readThemeCss(fileName);
      if (styleEl) {
        styleEl.textContent = css;
      }
      notifyThemeChanged(themeId);
      return;
    } catch {
      // Fallback safely to default theme if user deleted the external theme file.
      if (styleEl) {
        styleEl.textContent = "";
      }
      notifyThemeChanged(DEFAULT_THEME_ID);
      return;
    }
  }

  document.documentElement.dataset.theme = DEFAULT_THEME_ID;
  if (styleEl) {
    styleEl.textContent = "";
  }
  notifyThemeChanged(DEFAULT_THEME_ID);
}
