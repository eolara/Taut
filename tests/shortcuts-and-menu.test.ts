// @vitest-environment jsdom
import type { LazyStore } from "@tauri-apps/plugin-store";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildMenuGroups } from "@/components/titlebar/menu-config";
import {
  captureShortcutFromKeyboardEvent,
  findShortcutConflict,
  formatShortcut,
  getEffectiveShortcutTemplate,
  isShortcutCustomizable,
  normalizeShortcutTemplate,
  parseShortcutBinding,
  sanitizeShortcutOverrides,
  SHORTCUT_GROUPS,
  SHORTCUTS,
  UNBOUND_SHORTCUT,
} from "@/constants/shortcuts";
import {
  canTriggerAppShortcutInInput,
  isInputControlFocused,
  matchAppShortcut,
  matchEditorCommandShortcut,
} from "@/hooks/useGlobalShortcuts";
import { translate } from "@/i18n";
import {
  getDefaultSettings,
  mergeSettingsPatch,
  parseLocalStorageEventPatch,
  readTauriStoreSettings,
} from "@/stores/settings-schema";
import { useSettingsStore } from "@/stores/settingsStore";

describe("Shared shortcuts SSOT & Titlebar menu configuration", () => {
  beforeEach(() => {
    useSettingsStore.setState({ shortcutOverrides: {} });
  });

  it("formats Windows/Linux vs macOS shortcuts consistently from a single source", () => {
    expect(formatShortcut("save", false)).toBe("Ctrl+S");
    expect(formatShortcut("save", true)).toBe("⌘+S");
    expect(formatShortcut("redo", false)).toBe("Ctrl+Y");
    expect(formatShortcut("redo", true)).toBe("⌘+Shift+Z");
    expect(formatShortcut("moveBlockUp", false)).toBe("Alt+↑");
    expect(formatShortcut("moveBlockUp", true)).toBe("⌥+↑");
    expect(formatShortcut("sourceMode", false)).toBe("Ctrl+/");

    // Ensure every shortcut referenced in SHORTCUT_GROUPS exists in SHORTCUTS with unique labels,
    // including all heading levels H1-H6 so conflict replacement never leaves a hidden unbound key.
    const seen = new Set<string>();
    for (const group of SHORTCUT_GROUPS) {
      expect(translate("en", group.titleKey).length).toBeGreaterThan(0);
      expect(translate("zh-CN", group.titleKey).length).toBeGreaterThan(0);
      for (const item of group.items) {
        expect(SHORTCUTS[item.shortcutId]).toBeDefined();
        expect(seen.has(item.shortcutId)).toBe(false);
        seen.add(item.shortcutId);
      }
    }
    for (const h of ["heading1", "heading2", "heading3", "heading4", "heading5", "heading6"]) {
      expect(seen.has(h)).toBe(true);
    }
  });

  it("parses, normalizes, captures, and validates shortcut bindings and conflicts", () => {
    expect(parseShortcutBinding("{mod}+Shift+K")).toEqual({
      mod: true,
      alt: false,
      shift: true,
      key: "K",
    });
    expect(normalizeShortcutTemplate("Ctrl+Alt+b")).toBe("{mod}+Alt+B");
    expect(normalizeShortcutTemplate("⌥+ArrowUp")).toBe("Alt+↑");
    expect(normalizeShortcutTemplate("F4")).toBe("F4");
    expect(normalizeShortcutTemplate("a")).toBeNull();
    expect(normalizeShortcutTemplate("")).toBeNull();
    expect(normalizeShortcutTemplate("{mod}+A+B")).toBeNull();

    expect(
      captureShortcutFromKeyboardEvent(
        new KeyboardEvent("keydown", { ctrlKey: true, altKey: true, code: "KeyB", key: "b" }),
      ),
    ).toBe("{mod}+Alt+B");
    expect(
      captureShortcutFromKeyboardEvent(
        new KeyboardEvent("keydown", { altKey: true, shiftKey: true, code: "Digit5", key: "%" }),
      ),
    ).toBe("Alt+Shift+5");
    expect(
      captureShortcutFromKeyboardEvent(new KeyboardEvent("keydown", { code: "F2", key: "F2" })),
    ).toBe("F2");
    expect(
      captureShortcutFromKeyboardEvent(new KeyboardEvent("keydown", { key: "Control" })),
    ).toBeNull();
    expect(
      captureShortcutFromKeyboardEvent(new KeyboardEvent("keydown", { key: "Escape" })),
    ).toBeNull();
    expect(
      captureShortcutFromKeyboardEvent(new KeyboardEvent("keydown", { code: "KeyA", key: "a" })),
    ).toBeNull();

    // Formatting and overrides
    const overrides = { bold: "{mod}+Alt+B", italic: UNBOUND_SHORTCUT } as const;
    expect(formatShortcut("bold", false, overrides)).toBe("Ctrl+Alt+B");
    expect(formatShortcut("bold", true, overrides)).toBe("⌘+⌥+B");
    expect(formatShortcut("italic", false, overrides)).toBe("");
    // System-reserved shortcuts ignore overrides
    expect(isShortcutCustomizable("undo")).toBe(false);
    expect(isShortcutCustomizable("bold")).toBe(true);
    expect(getEffectiveShortcutTemplate("undo", false, { undo: "{mod}+Alt+U" })).toBe("{mod}+Z");

    // Conflict detection against default, system-reserved, and overridden bindings
    expect(findShortcutConflict("bold", "{mod}+I", false, {})).toBe("italic");
    expect(findShortcutConflict("bold", "{mod}+C", false, {})).toBe("copy");
    expect(findShortcutConflict("sourceMode", "{mod}+Alt+B", false, overrides)).toBe("bold");
    // Unbound italic no longer occupies {mod}+I
    expect(findShortcutConflict("bold", "{mod}+I", false, overrides)).toBeNull();
    expect(findShortcutConflict("bold", "{mod}+Alt+J", false, overrides)).toBeNull();

    // Sanitization drops unknown, invalid, and reserved entries
    expect(
      sanitizeShortcutOverrides({
        bold: "ctrl+alt+b",
        italic: "",
        undo: "{mod}+Alt+Z",
        unknownKey: "{mod}+Alt+X",
        save: "bare",
      }),
    ).toEqual({
      bold: "{mod}+Alt+B",
      italic: "",
    });
  });

  it("builds all 6 desktop menu groups with consistent shortcuts and reflects custom overrides", () => {
    const runCmd = vi.fn();
    const runAction = vi.fn((fn: () => void) => fn());
    const onOpenFind = vi.fn();
    const onExportPdf = vi.fn();

    const groups = buildMenuGroups({
      t: (key, params) => translate("zh-CN", key, params),
      locale: "zh-CN",
      isMac: false,
      shortcutOverrides: {
        bold: "{mod}+Alt+B",
        italic: UNBOUND_SHORTCUT,
      },
      sidebarOpen: true,
      mode: "wysiwyg",
      focusMode: false,
      typewriterMode: false,
      runAction,
      runCmd,
      onNewWindow: vi.fn(),
      onImportPandoc: vi.fn(),
      onExportPdf,
      onExportHtml: vi.fn(),
      onExportPng: vi.fn(),
      onExportPandoc: vi.fn(),
      onExportWithPrevious: vi.fn(),
      onExportOverwritePrevious: vi.fn(),
      onOpenFind,
      onOpenReplace: vi.fn(),
      onOpenWorkspaceSearch: vi.fn(),
      onOpenQuickOpen: vi.fn(),
      onOpenSettings: vi.fn(),
      onOpenAbout: vi.fn(),
      onToggleSidebar: vi.fn(),
      onToggleMode: vi.fn(),
      onToggleFocusMode: vi.fn(),
      onToggleTypewriterMode: vi.fn(),
    });

    expect(groups.map((g) => g.key)).toEqual([
      "file",
      "edit",
      "paragraph",
      "format",
      "view",
      "help",
    ]);

    const fileGroup = groups.find((g) => g.key === "file")!;
    const exportPdfItem = fileGroup.items.find(
      (i) => i.type === "item" && i.label === translate("zh-CN", "menu.exportPdf"),
    );
    expect(exportPdfItem).toBeDefined();
    if (exportPdfItem && exportPdfItem.type === "item") {
      exportPdfItem.action();
    }
    expect(onExportPdf).toHaveBeenCalledTimes(1);

    const editGroup = groups.find((g) => g.key === "edit")!;
    const findItem = editGroup.items.find(
      (i) => i.type === "item" && i.shortcut === formatShortcut("find", false),
    );
    expect(findItem).toBeDefined();
    if (findItem && findItem.type === "item") {
      findItem.action();
    }
    expect(onOpenFind).toHaveBeenCalledTimes(1);

    const formatGroup = groups.find((g) => g.key === "format")!;
    const boldItem = formatGroup.items.find(
      (i) => i.type === "item" && i.label === translate("zh-CN", "menu.bold"),
    );
    expect(boldItem).toBeDefined();
    if (boldItem && boldItem.type === "item") {
      expect(boldItem.shortcut).toBe("Ctrl+Alt+B");
      boldItem.action();
    }
    expect(runCmd).toHaveBeenCalledWith("format.bold");

    const italicItem = formatGroup.items.find(
      (i) => i.type === "item" && i.label === translate("zh-CN", "menu.italic"),
    );
    expect(italicItem).toBeDefined();
    if (italicItem && italicItem.type === "item") {
      expect(italicItem.shortcut).toBeUndefined();
    }
  });

  it("matches default and overridden app/editor shortcuts and detects input/dialog focus safely", () => {
    expect(
      matchEditorCommandShortcut(new KeyboardEvent("keydown", { ctrlKey: true, key: "b" })),
    ).toBe("format.bold");
    expect(
      matchEditorCommandShortcut(
        new KeyboardEvent("keydown", { ctrlKey: true, shiftKey: true, key: "K" }),
      ),
    ).toBe("paragraph.codeBlock");
    expect(
      matchEditorCommandShortcut(
        new KeyboardEvent("keydown", { ctrlKey: true, code: "Digit2", key: "2" }),
      ),
    ).toBe("paragraph.heading2");
    expect(
      matchEditorCommandShortcut(
        new KeyboardEvent("keydown", { altKey: true, shiftKey: true, code: "Digit5", key: "%" }),
      ),
    ).toBe("format.strikethrough");
    expect(
      matchEditorCommandShortcut(
        new KeyboardEvent("keydown", { altKey: true, code: "ArrowUp", key: "ArrowUp" }),
      ),
    ).toBe("edit.moveBlockUp");

    // Overridden & unbound shortcuts
    const custom = {
      bold: "{mod}+Alt+B",
      italic: UNBOUND_SHORTCUT,
      sourceMode: "{mod}+Alt+S",
    };
    expect(
      matchEditorCommandShortcut(
        new KeyboardEvent("keydown", { ctrlKey: true, altKey: true, code: "KeyB", key: "b" }),
        custom,
      ),
    ).toBe("format.bold");
    expect(
      matchEditorCommandShortcut(
        new KeyboardEvent("keydown", { ctrlKey: true, code: "KeyB", key: "b" }),
        custom,
      ),
    ).toBeNull();
    expect(
      matchEditorCommandShortcut(
        new KeyboardEvent("keydown", { ctrlKey: true, code: "KeyI", key: "i" }),
        custom,
      ),
    ).toBeNull();
    expect(
      matchAppShortcut(
        new KeyboardEvent("keydown", { ctrlKey: true, altKey: true, code: "KeyS", key: "s" }),
        custom,
      ),
    ).toBe("sourceMode");
    expect(
      matchAppShortcut(
        new KeyboardEvent("keydown", { ctrlKey: true, code: "Slash", key: "/" }),
        custom,
      ),
    ).toBeNull();

    // Bare F-keys and Alt-only shortcuts yield when an input control is focused
    expect(
      canTriggerAppShortcutInInput(new KeyboardEvent("keydown", { code: "F2", key: "F2" })),
    ).toBe(false);
    expect(
      canTriggerAppShortcutInInput(
        new KeyboardEvent("keydown", { altKey: true, code: "KeyS", key: "s" }),
      ),
    ).toBe(false);
    expect(
      canTriggerAppShortcutInInput(
        new KeyboardEvent("keydown", { ctrlKey: true, code: "KeyF", key: "f" }),
      ),
    ).toBe(true);

    const input = document.createElement("input");
    expect(isInputControlFocused(input)).toBe(true);

    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    dialog.appendChild(svg);
    document.body.appendChild(dialog);
    expect(isInputControlFocused(svg)).toBe(true);
    dialog.remove();

    const prose = document.createElement("div");
    expect(isInputControlFocused(prose)).toBe(false);
  });

  it("persists shortcutOverrides in settings schema and handles store set/replace/reset cleanly", async () => {
    const merged = mergeSettingsPatch(getDefaultSettings(), {
      shortcutOverrides: {
        bold: "ctrl+alt+b",
        italic: UNBOUND_SHORTCUT,
        undo: "{mod}+Alt+Z",
      },
    });
    expect(merged.shortcutOverrides).toEqual({
      bold: "{mod}+Alt+B",
      italic: "",
    });

    const mockStore = {
      get: async <T>(key: string) =>
        (key === "shortcutOverrides"
          ? { bold: "{mod}+Alt+B", italic: UNBOUND_SHORTCUT }
          : undefined) as T | undefined,
    } as unknown as LazyStore;
    const hydrated = await readTauriStoreSettings(mockStore, getDefaultSettings());
    expect(hydrated.shortcutOverrides).toEqual({
      bold: "{mod}+Alt+B",
      italic: "",
    });

    expect(
      parseLocalStorageEventPatch(
        "taut.shortcutOverrides",
        JSON.stringify({ bold: "ctrl+alt+b", undo: "{mod}+Alt+Z" }),
      ),
    ).toEqual({
      shortcutOverrides: { bold: "{mod}+Alt+B" },
    });

    const store = useSettingsStore.getState();
    await store.setShortcutOverride("bold", "{mod}+Alt+B");
    expect(useSettingsStore.getState().shortcutOverrides).toEqual({ bold: "{mod}+Alt+B" });

    // Replacing a conflicting shortcut clears the previous owner to UNBOUND_SHORTCUT
    await store.setShortcutOverride("italic", "{mod}+Alt+B", { replaceConflictId: "bold" });
    expect(useSettingsStore.getState().shortcutOverrides).toEqual({
      bold: "",
      italic: "{mod}+Alt+B",
    });

    // Setting back to default removes the override key cleanly
    await store.setShortcutOverride("italic", "{mod}+I");
    expect(useSettingsStore.getState().shortcutOverrides).toEqual({ bold: "" });

    // Single-item reset restores default
    await store.resetShortcutOverride("bold");
    expect(useSettingsStore.getState().shortcutOverrides).toEqual({});

    // System-reserved shortcut cannot be overridden
    await store.setShortcutOverride("undo", "{mod}+Alt+Z");
    expect(useSettingsStore.getState().shortcutOverrides).toEqual({});

    // Reset all clears every override
    await store.setShortcutOverride("bold", "{mod}+Alt+B");
    await store.setShortcutOverride("sourceMode", "{mod}+Alt+S");
    await store.resetAllShortcuts();
    expect(useSettingsStore.getState().shortcutOverrides).toEqual({});
  });
});
