// @vitest-environment jsdom
import { editorViewCtx } from "@milkdown/kit/core";
import { getMarkdown } from "@milkdown/kit/utils";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMilkdownEditor } from "@/components/editor/milkdown/createMilkdownEditor";
import { renderMathToHtml } from "@/components/editor/milkdown/katexLoader";
import {
  isLikelyLatexMathExpression,
  normalizeAiLatexDelimiters,
} from "@/components/editor/milkdown/mathSyntax";
import { AppearanceTab } from "@/components/settings/AppearanceTab";
import { resolveEffectiveThemeId } from "@/services/theme-manager";
import { useSettingsStore } from "@/stores/settingsStore";

describe("Module 1: Follow-system theme, AI LaTeX delimiters, and KaTeX mhchem", () => {
  beforeEach(async () => {
    await useSettingsStore.getState().setFollowSystemTheme(false);
    await useSettingsStore.getState().setLightThemeId("github");
    await useSettingsStore.getState().setDarkThemeId("nord");
    await useSettingsStore.getState().setThemeId("github");
    await useSettingsStore.getState().setLocaleSetting("en");
  });

  afterEach(async () => {
    cleanup();
    await useSettingsStore.getState().setFollowSystemTheme(false);
    await useSettingsStore.getState().setThemeId("github");
    await useSettingsStore.getState().setLocaleSetting("system");
  });

  it("resolves and live-switches paired Light and Dark themes when OS color scheme changes", async () => {
    expect(
      resolveEffectiveThemeId({
        themeId: "academic",
        followSystemTheme: false,
        lightThemeId: "github",
        darkThemeId: "nord",
        systemPrefersDark: true,
      }),
    ).toBe("academic");

    expect(
      resolveEffectiveThemeId({
        themeId: "github",
        followSystemTheme: true,
        lightThemeId: "lapis",
        darkThemeId: "taut-dark",
        systemPrefersDark: false,
      }),
    ).toBe("lapis");

    expect(
      resolveEffectiveThemeId({
        themeId: "github",
        followSystemTheme: true,
        lightThemeId: "lapis",
        darkThemeId: "taut-dark",
        systemPrefersDark: true,
      }),
    ).toBe("taut-dark");

    // Enable follow-system mode and pair Lapis (Light) + Taut Dark (Dark)
    await useSettingsStore.getState().setFollowSystemTheme(true);
    await useSettingsStore.getState().syncSystemColorScheme(false);
    await useSettingsStore.getState().setLightThemeId("lapis");
    await useSettingsStore.getState().setDarkThemeId("taut-dark");

    expect(useSettingsStore.getState().themeId).toBe("lapis");
    expect(document.documentElement.dataset.theme).toBe("lapis");

    // OS switches to Dark Mode -> Taut automatically activates paired dark theme
    await useSettingsStore.getState().syncSystemColorScheme(true);
    expect(useSettingsStore.getState().themeId).toBe("taut-dark");
    expect(document.documentElement.dataset.theme).toBe("taut-dark");

    // OS switches back to Light Mode -> Taut automatically returns to Lapis
    await useSettingsStore.getState().syncSystemColorScheme(false);
    expect(useSettingsStore.getState().themeId).toBe("lapis");
    expect(document.documentElement.dataset.theme).toBe("lapis");

    // Selecting a custom CSS theme exits follow-system mode cleanly
    await useSettingsStore.getState().setThemeId("custom:studio.css");
    expect(useSettingsStore.getState().followSystemTheme).toBe(false);
    expect(useSettingsStore.getState().themeId).toBe("custom:studio.css");
  });

  it("renders follow-system toggle and paired Light/Dark controls in AppearanceTab", async () => {
    render(<AppearanceTab userThemes={[]} onRefreshThemes={() => {}} />);

    const toggle = screen.getByTestId("follow-system-theme-toggle");
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(toggle);
    await waitFor(() => {
      expect(useSettingsStore.getState().followSystemTheme).toBe(true);
      expect(toggle.getAttribute("aria-checked")).toBe("true");
    });

    // Clicking Academic pairs it for Light mode without leaving follow-system mode
    const academicCard = document.querySelector<HTMLButtonElement>('[data-theme-card="academic"]');
    expect(academicCard).not.toBeNull();
    fireEvent.click(academicCard!);
    await waitFor(() => {
      expect(useSettingsStore.getState().lightThemeId).toBe("academic");
      expect(useSettingsStore.getState().followSystemTheme).toBe(true);
    });
  });

  it("normalizes ChatGPT/Claude LaTeX delimiters while leaving code blocks, prose escapes, and currency untouched", () => {
    expect(isLikelyLatexMathExpression("E = mc^2")).toBe(true);
    expect(isLikelyLatexMathExpression("\\ce{H2O}")).toBe(true);
    expect(isLikelyLatexMathExpression("x")).toBe(true);
    expect(isLikelyLatexMathExpression("f(x)")).toBe(true);
    expect(isLikelyLatexMathExpression("optional")).toBe(false);
    expect(isLikelyLatexMathExpression("not link")).toBe(false);

    const input = [
      "Given \\( E = mc^2 \\) and variable \\(x\\), reaction \\(\\ce{H2O}\\).",
      "",
      "\\[",
      "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
      "\\]",
      "",
      "\\[ a^2 + b^2 = c^2 \\]",
      "",
      "Keep prose: \\(optional\\), \\[not link\\], inline `\\(x + y\\)`, price $100 to $200.",
      "",
      "```latex",
      "\\[",
      "\\sum_{i=1}^n i",
      "\\]",
      "```",
    ].join("\n");

    const normalized = normalizeAiLatexDelimiters(input);
    expect(normalized).toContain("Given $E = mc^2$ and variable $x$, reaction $\\ce{H2O}$.");
    expect(normalized).toContain("$$\n\\int_0^1 x^2 \\, dx = \\frac{1}{3}\n$$");
    expect(normalized).toContain("$$\na^2 + b^2 = c^2\n$$");
    expect(normalized).toContain("\\(optional\\)");
    expect(normalized).toContain("\\[not link\\]");
    expect(normalized).toContain("inline `\\(x + y\\)`");
    expect(normalized).toContain("$100 to $200");
    // Fenced code block remains verbatim
    expect(normalized).toContain("```latex\n\\[\n\\sum_{i=1}^n i\n\\]\n```");
  });

  it("parses direct LaTeX delimiters in Milkdown into live math nodes and renders mhchem chemistry formulas via KaTeX", async () => {
    const src = [
      "Energy \\(E = mc^2\\) and water \\(\\ce{H2O}\\), with prose \\(optional\\) and \\[not link\\].",
      "",
      "\\[",
      "\\ce{CH4 + 2O2 -> CO2 + 2H2O}",
      "\\]",
    ].join("\n");

    const root = document.createElement("div");
    document.body.appendChild(root);
    const editor = await createMilkdownEditor({
      root,
      defaultValue: src,
      getAssetToken: () => null,
      getPlatform: () => "windows",
    });

    try {
      const view = editor.ctx.get(editorViewCtx);
      const inlineMathValues: string[] = [];
      const blockMathValues: string[] = [];
      view.state.doc.descendants((node) => {
        if (node.type.name === "math_inline") {
          inlineMathValues.push(String(node.attrs.value ?? ""));
        } else if (node.type.name === "math_block") {
          blockMathValues.push(String(node.attrs.value ?? node.textContent ?? ""));
        }
      });

      expect(inlineMathValues).toEqual(["E = mc^2", "\\ce{H2O}"]);
      expect(blockMathValues).toEqual(["\\ce{CH4 + 2O2 -> CO2 + 2H2O}"]);
      expect(view.state.doc.textContent).toContain("(optional)");
      expect(view.state.doc.textContent).toContain("[not link]");
    } finally {
      await editor.destroy();
      root.remove();
    }

    // Verify mhchem renders cleanly in KaTeX without error styling
    const inlineChemHtml = await renderMathToHtml("\\ce{H2O}", false);
    expect(inlineChemHtml).toContain("katex");
    expect(inlineChemHtml).not.toContain("#cc0000");

    const blockChemHtml = await renderMathToHtml("\\ce{CH4 + 2O2 -> CO2 + 2H2O}", true);
    expect(blockChemHtml).toContain("katex-display");
    expect(blockChemHtml).not.toContain("#cc0000");
  });

  it("smart-pastes ChatGPT-style LaTeX text (even with noisy HTML wrapper) into live math nodes", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);
    const editor = await createMilkdownEditor({
      root,
      defaultValue: "",
      getAssetToken: () => null,
      getPlatform: () => "windows",
    });

    try {
      const view = editor.ctx.get(editorViewCtx);
      const pastedPlain = "Result: \\(a^2 + b^2 = c^2\\)\n\n\\[\n\\frac{1}{2}\n\\]";
      const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          files: [],
          getData: (type: string) => {
            if (type === "text/plain") return pastedPlain;
            if (type === "text/html") return `<p><span>${pastedPlain}</span></p>`;
            return "";
          },
        },
      });

      view.dom.dispatchEvent(pasteEvent);

      const md = editor.action(getMarkdown());
      expect(md).toContain("$a^2 + b^2 = c^2$");
      expect(md).toContain("$$\n\\frac{1}{2}\n$$");
    } finally {
      await editor.destroy();
      root.remove();
    }
  });
});
