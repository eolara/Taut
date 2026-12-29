// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceTab } from "@/components/settings/AppearanceTab";
import {
  applyActiveTheme,
  BUILTIN_THEMES,
  DEFAULT_THEME_ID,
  isBuiltinThemeId,
  isDarkBuiltinThemeId,
  normalizeThemeId,
} from "@/services/theme-manager";
import { getDefaultSettings, mergeSettingsPatch } from "@/stores/settings-schema";
import { useSettingsStore } from "@/stores/settingsStore";

beforeEach(() => {
  useSettingsStore.setState({ localeSetting: "en", locale: "en", themeId: DEFAULT_THEME_ID });
  document.documentElement.dataset.theme = DEFAULT_THEME_ID;
});

afterEach(() => {
  cleanup();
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
    expect(ids).toEqual(["github", "academic", "newsprint", "taut-dark", "nord"]);

    for (const id of ids) {
      expect(isBuiltinThemeId(id)).toBe(true);
    }
    expect(isBuiltinThemeId("unknown-theme")).toBe(false);

    expect(isDarkBuiltinThemeId("taut-dark")).toBe(true);
    expect(isDarkBuiltinThemeId("nord")).toBe(true);
    expect(isDarkBuiltinThemeId("github")).toBe(false);
    expect(isDarkBuiltinThemeId("academic")).toBe(false);
    expect(isDarkBuiltinThemeId("newsprint")).toBe(false);
  });

  it("lazy-loads and applies academic and nord themes while emitting theme-changed events", async () => {
    const events: string[] = [];
    const listener = (e: Event) => {
      events.push((e as CustomEvent<{ themeId: string }>).detail.themeId);
    };
    window.addEventListener("taut:theme-changed", listener);

    try {
      await applyActiveTheme("taut-light");
      expect(document.documentElement.dataset.theme).toBe("github");

      await applyActiveTheme("academic");
      expect(document.documentElement.dataset.theme).toBe("academic");

      await applyActiveTheme("nord");
      expect(document.documentElement.dataset.theme).toBe("nord");

      expect(events).toEqual(["github", "academic", "nord"]);
    } finally {
      window.removeEventListener("taut:theme-changed", listener);
    }
  });

  it("renders grouped Light and Dark preview cards in AppearanceTab and switches themes cleanly", async () => {
    render(<AppearanceTab userThemes={[]} onRefreshThemes={vi.fn()} />);

    expect(screen.getByText("Light")).toBeTruthy();
    expect(screen.getByText("Dark")).toBeTruthy();

    const githubBtn = screen.getByRole("button", { name: /GitHub/i });
    const nordBtn = screen.getByRole("button", { name: /Nord/i });
    const academicBtn = screen.getByRole("button", { name: /Academic/i });
    expect(githubBtn.getAttribute("aria-pressed")).toBe("true");
    expect(nordBtn.getAttribute("aria-pressed")).toBe("false");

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
  });
});
