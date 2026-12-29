import { readThemeCss } from "@/services/tauri-api";

export type BuiltinThemeId =
  "taut-light" | "github" | "academic" | "newsprint" | "taut-dark" | "nord";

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
    id: "taut-light",
    group: "light",
    previewBg: "#ffffff",
    previewSurface: "#f8f9fb",
    previewCodeBg: "#f3f5f8",
    previewBorder: "#e5e8ee",
    previewText: "#1f2328",
    previewMuted: "#656d76",
    previewAccent: "#2563eb",
  },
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
] as const;

const BUILTIN_THEME_ID_SET = new Set<string>(BUILTIN_THEMES.map((t) => t.id));
const DARK_BUILTIN_THEME_ID_SET = new Set<string>(
  BUILTIN_THEMES.filter((t) => t.group === "dark").map((t) => t.id),
);

const LAZY_THEME_LOADERS: Partial<Record<BuiltinThemeId, () => Promise<unknown>>> = {
  github: () => import("@/themes/github.css"),
  academic: () => import("@/themes/academic.css"),
  nord: () => import("@/themes/nord.css"),
};

const loadedLazyThemes = new Set<BuiltinThemeId>();
const USER_THEME_STYLE_ID = "taut-user-theme-style";

export function isBuiltinThemeId(id: string): id is BuiltinThemeId {
  return BUILTIN_THEME_ID_SET.has(id);
}

export function isDarkBuiltinThemeId(id: string | undefined | null): boolean {
  return typeof id === "string" && DARK_BUILTIN_THEME_ID_SET.has(id);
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
 * Applies either a built-in theme (on-demand CSS loading for extra themes so cold-start stays lean)
 * or dynamically loads a custom CSS file from the user's `themes/` config folder.
 */
export async function applyActiveTheme(themeId: string): Promise<void> {
  if (typeof document === "undefined") {
    return;
  }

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
    document.documentElement.dataset.theme = "taut-light";
    try {
      const css = await readThemeCss(fileName);
      if (styleEl) {
        styleEl.textContent = css;
      }
      notifyThemeChanged(themeId);
      return;
    } catch {
      // Fallback safely to taut-light if user deleted the external theme file.
      if (styleEl) {
        styleEl.textContent = "";
      }
      notifyThemeChanged("taut-light");
      return;
    }
  }

  document.documentElement.dataset.theme = "taut-light";
  if (styleEl) {
    styleEl.textContent = "";
  }
  notifyThemeChanged("taut-light");
}
