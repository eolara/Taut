// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMermaidThemeConfig } from "@/components/editor/milkdown/mermaidLoader";
import { AppearanceTab } from "@/components/settings/AppearanceTab";
import {
  applyActiveTheme,
  BUILTIN_THEMES,
  DEFAULT_THEME_ID,
  isBuiltinThemeId,
  isDarkBuiltinThemeId,
  normalizeThemeId,
  resolveEditorFontFamilyCss,
  resolveEditorMonoFamilyCss,
  sanitizeFontFamilySetting,
} from "@/services/theme-manager";
import { getDefaultSettings, mergeSettingsPatch } from "@/stores/settings-schema";
import { useSettingsStore } from "@/stores/settingsStore";
import { computeDocumentStats } from "@/utils/document-metrics";

beforeEach(() => {
  useSettingsStore.setState({
    localeSetting: "en",
    locale: "en",
    themeId: DEFAULT_THEME_ID,
    editorFontFamily: "theme",
    editorMonoFamily: "default",
    editorFontSize: 16,
    editorMaxWidth: 780,
    editorLineHeight: 1.75,
    cjkAutoSpace: true,
    firstLineIndent: false,
    compactTitlebar: false,
  });
  document.documentElement.dataset.theme = DEFAULT_THEME_ID;
  document.documentElement.dataset.cjkAutospace = "true";
  document.documentElement.dataset.firstLineIndent = "false";
});

afterEach(() => {
  cleanup();
  useSettingsStore.setState({
    localeSetting: "en",
    locale: "en",
    themeId: DEFAULT_THEME_ID,
    editorFontFamily: "theme",
    editorMonoFamily: "default",
    editorLineHeight: 1.75,
    compactTitlebar: false,
  });
  document.documentElement.style.removeProperty("--taut-user-font-sans");
  document.documentElement.style.removeProperty("--taut-user-font-mono");
  document.documentElement.style.removeProperty("--taut-editor-line-height");
});

describe("Built-in themes & AppearanceTab preview cards", () => {
  it("uses github as default theme, normalizes legacy taut-light, and classifies light/dark accurately", () => {
    expect(DEFAULT_THEME_ID).toBe("github");
    expect(getDefaultSettings().themeId).toBe("github");
    expect(normalizeThemeId("taut-light")).toBe("github");
    expect(mergeSettingsPatch(getDefaultSettings(), { themeId: "taut-light" }).themeId).toBe(
      "github",
    );

    const ids = BUILTIN_THEMES.map((t) => t.id);
    expect(ids).toEqual([
      "github",
      "lapis",
      "academic",
      "newsprint",
      "taut-dark",
      "nord",
      "charcoal",
    ]);

    for (const id of ids) {
      expect(isBuiltinThemeId(id)).toBe(true);
    }
    expect(isBuiltinThemeId("unknown-theme")).toBe(false);

    expect(isDarkBuiltinThemeId("taut-dark")).toBe(true);
    expect(isDarkBuiltinThemeId("nord")).toBe(true);
    expect(isDarkBuiltinThemeId("charcoal")).toBe(true);
    expect(isDarkBuiltinThemeId("github")).toBe(false);
    expect(isDarkBuiltinThemeId("lapis")).toBe(false);
    expect(isDarkBuiltinThemeId("academic")).toBe(false);
    expect(isDarkBuiltinThemeId("newsprint")).toBe(false);
  });

  it("lazy-loads and applies lapis, academic, and nord themes while deriving cohesive Mermaid palettes", async () => {
    const events: string[] = [];
    const listener = (e: Event) => {
      events.push((e as CustomEvent<{ themeId: string }>).detail.themeId);
    };
    window.addEventListener("taut:theme-changed", listener);

    try {
      await applyActiveTheme("taut-light");
      expect(document.documentElement.dataset.theme).toBe("github");

      await applyActiveTheme("lapis");
      expect(document.documentElement.dataset.theme).toBe("lapis");

      await applyActiveTheme("academic");
      expect(document.documentElement.dataset.theme).toBe("academic");

      await applyActiveTheme("nord");
      expect(document.documentElement.dataset.theme).toBe("nord");

      const nordMermaid = buildMermaidThemeConfig();
      expect(nordMermaid.theme).toBe("base");
      expect(nordMermaid.themeVariables.darkMode).toBe(true);

      await applyActiveTheme("charcoal");
      expect(document.documentElement.dataset.theme).toBe("charcoal");
      const charcoalMermaid = buildMermaidThemeConfig();
      expect(charcoalMermaid.theme).toBe("base");
      expect(charcoalMermaid.themeVariables.darkMode).toBe(true);

      await applyActiveTheme("github");
      const lightMermaid = buildMermaidThemeConfig();
      expect(lightMermaid.themeVariables.darkMode).toBe(false);

      expect(events).toEqual(["github", "lapis", "academic", "nord", "charcoal", "github"]);
    } finally {
      window.removeEventListener("taut:theme-changed", listener);
    }
  });

  it("resolves typography font presets safely, preserves CJK mono fallback, and computes rich document stats", () => {
    expect(resolveEditorFontFamilyCss("theme")).toBeNull();
    expect(resolveEditorFontFamilyCss("serif")).toMatch(/Source Serif 4|Songti SC/i);
    expect(resolveEditorFontFamilyCss("lxgw")).toMatch(/LXGW WenKai/i);
    expect(sanitizeFontFamilySetting("MyFont; } body { color: red;")).toBe(
      "MyFont  body  color: red",
    );

    expect(resolveEditorMonoFamilyCss("default")).toBeNull();
    expect(resolveEditorMonoFamilyCss("jetbrains")).toMatch(/JetBrains Mono.*Microsoft YaHei/i);
    expect(resolveEditorMonoFamilyCss("cascadia")).toMatch(/Cascadia Code.*PingFang SC/i);

    const defaults = getDefaultSettings();
    const merged = mergeSettingsPatch(defaults, {
      editorLineHeight: 1.9,
      editorFontFamily: "lxgw",
      editorMonoFamily: "jetbrains",
      compactTitlebar: true,
    });
    expect(merged.editorLineHeight).toBe(1.9);
    expect(merged.editorFontFamily).toBe("lxgw");
    expect(merged.editorMonoFamily).toBe("jetbrains");
    expect(merged.compactTitlebar).toBe(true);
    expect(mergeSettingsPatch(defaults, { editorLineHeight: 9.9 }).editorLineHeight).toBe(1.75);

    const stats = computeDocumentStats(
      "---\ntitle: Test\n---\n\n第一段包含中文和 English words.\n\n第二段在这里。\n",
    );
    expect(stats.words).toBe(16);
    expect(stats.paragraphs).toBe(2);
    expect(stats.lines).toBe(8);
    expect(stats.charsWithoutSpaces).toBeGreaterThan(0);
    expect(stats.charsWithSpaces).toBeGreaterThanOrEqual(stats.charsWithoutSpaces);
    expect(stats.readingMinutes).toBe(1);
    expect(computeDocumentStats("").readingMinutes).toBe(0);
  });

  it("renders grouped Light and Dark preview cards plus typography controls in AppearanceTab", async () => {
    render(<AppearanceTab userThemes={[]} onRefreshThemes={vi.fn()} />);

    expect(screen.getByText("Light")).toBeTruthy();
    expect(screen.getByText("Dark")).toBeTruthy();

    const githubBtn = screen.getByRole("button", { name: /GitHub/i });
    const lapisBtn = screen.getByRole("button", { name: /Lapis/i });
    const nordBtn = screen.getByRole("button", { name: /Nord/i });
    const charcoalBtn = screen.getByRole("button", { name: /Warm Charcoal/i });
    const academicBtn = screen.getByRole("button", { name: /Academic/i });
    expect(githubBtn.getAttribute("aria-pressed")).toBe("true");
    expect(lapisBtn.getAttribute("aria-pressed")).toBe("false");

    fireEvent.click(lapisBtn);
    await waitFor(() => {
      expect(useSettingsStore.getState().themeId).toBe("lapis");
      expect(document.documentElement.dataset.theme).toBe("lapis");
      expect(lapisBtn.getAttribute("aria-pressed")).toBe("true");
    });

    fireEvent.click(charcoalBtn);
    await waitFor(() => {
      expect(useSettingsStore.getState().themeId).toBe("charcoal");
      expect(document.documentElement.dataset.theme).toBe("charcoal");
      expect(charcoalBtn.getAttribute("aria-pressed")).toBe("true");
    });

    fireEvent.click(nordBtn);
    await waitFor(() => {
      expect(useSettingsStore.getState().themeId).toBe("nord");
      expect(document.documentElement.dataset.theme).toBe("nord");
      expect(nordBtn.getAttribute("aria-pressed")).toBe("true");
    });

    fireEvent.click(academicBtn);
    await waitFor(() => {
      expect(useSettingsStore.getState().themeId).toBe("academic");
      expect(document.documentElement.dataset.theme).toBe("academic");
      expect(academicBtn.getAttribute("aria-pressed")).toBe("true");
    });

    // Density preset & CJK typography toggles
    fireEvent.click(screen.getByTestId("density-preset-compact"));
    await waitFor(() => {
      const s = useSettingsStore.getState();
      expect(s.editorFontSize).toBe(15);
      expect(s.editorLineHeight).toBe(1.62);
      expect(s.editorMaxWidth).toBe(840);
    });

    fireEvent.click(screen.getByTestId("cjk-autospace-toggle"));
    fireEvent.click(screen.getByTestId("first-line-indent-toggle"));
    await waitFor(() => {
      const s = useSettingsStore.getState();
      expect(s.cjkAutoSpace).toBe(false);
      expect(s.firstLineIndent).toBe(true);
      expect(document.documentElement.dataset.cjkAutospace).toBe("false");
      expect(document.documentElement.dataset.firstLineIndent).toBe("true");
    });

    fireEvent.change(screen.getByLabelText("Body Font"), { target: { value: "serif" } });
    fireEvent.change(screen.getByLabelText("Code Font"), { target: { value: "jetbrains" } });
    fireEvent.change(screen.getByLabelText("Line Height"), { target: { value: "1.9" } });
    fireEvent.click(screen.getByRole("switch", { name: /Minimalist Titlebar/i }));

    await waitFor(() => {
      const s = useSettingsStore.getState();
      expect(s.editorFontFamily).toBe("serif");
      expect(s.editorMonoFamily).toBe("jetbrains");
      expect(s.editorLineHeight).toBe(1.9);
      expect(s.compactTitlebar).toBe(true);
    });
  });
});
