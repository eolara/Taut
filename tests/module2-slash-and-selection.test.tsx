// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SelectionToolbar } from "@/components/editor/SelectionToolbar";
import { SlashCommandMenu } from "@/components/editor/SlashCommandMenu";
import { AppearanceTab } from "@/components/settings/AppearanceTab";
import { translate } from "@/i18n";
import { useSettingsStore } from "@/stores/settingsStore";
import { filterSlashCommands, SLASH_COMMANDS } from "@/utils/slash-commands";
import { parseSlashTriggerInParagraph } from "@/utils/slash-trigger";

describe("Module 2: Slash Command Menu & Selection Format Toolbar", () => {
  beforeEach(async () => {
    await useSettingsStore.getState().setSelectionToolbar(true);
    await useSettingsStore.getState().setLocaleSetting("en");
  });

  afterEach(async () => {
    cleanup();
    await useSettingsStore.getState().setSelectionToolbar(true);
    await useSettingsStore.getState().setLocaleSetting("system");
  });

  it("parses clean paragraph-start slash triggers while rejecting paths, spaces, and mid-sentence slashes", () => {
    expect(parseSlashTriggerInParagraph("/", "")).toEqual({ query: "", triggerLength: 1 });
    expect(parseSlashTriggerInParagraph("/table", "")).toEqual({
      query: "table",
      triggerLength: 6,
    });
    expect(parseSlashTriggerInParagraph("/公式", "   ")).toEqual({
      query: "公式",
      triggerLength: 3,
    });

    // Must ignore paths, spaced text, non-start slashes, and trailing content
    expect(parseSlashTriggerInParagraph("/usr/local", "")).toBeNull();
    expect(parseSlashTriggerInParagraph("/ hello", "")).toBeNull();
    expect(parseSlashTriggerInParagraph("hello /table", "")).toBeNull();
    expect(parseSlashTriggerInParagraph("/table", "world")).toBeNull();
    expect(parseSlashTriggerInParagraph(`/${"a".repeat(25)}`, "")).toBeNull();
  });

  it("filters slash commands across English, Chinese, and Pinyin keywords with prefix priority", () => {
    const tEn = (k: Parameters<typeof translate>[1]) => translate("en", k);
    const tZh = (k: Parameters<typeof translate>[1]) => translate("zh-CN", k);

    expect(filterSlashCommands("", tEn)).toHaveLength(SLASH_COMMANDS.length);
    expect(filterSlashCommands("table", tEn)[0]?.id).toBe("table");
    expect(filterSlashCommands("mermaid", tEn)[0]?.id).toBe("mermaid");
    expect(filterSlashCommands("表格", tZh)[0]?.id).toBe("table");
    expect(filterSlashCommands("公式", tZh)[0]?.id).toBe("mathBlock");
    expect(filterSlashCommands("biaoge", tZh)[0]?.id).toBe("table");
    expect(filterSlashCommands("no-such-block", tEn)).toEqual([]);
  });

  it("navigates SlashCommandMenu via keyboard, selects on Enter/Tab, ignores IME composition, and closes on Escape", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();

    render(
      <SlashCommandMenu
        state={{
          from: 1,
          to: 3,
          query: "h",
          anchorRect: { top: 100, bottom: 120, left: 80 },
        }}
        onSelect={onSelect}
        onClose={onClose}
      />,
    );

    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThanOrEqual(3);
    expect(options[0].getAttribute("aria-selected")).toBe("true");

    // IME composing keydown must not hijack selection
    const composingEnter = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(composingEnter, "isComposing", { value: true });
    window.dispatchEvent(composingEnter);
    expect(onSelect).not.toHaveBeenCalled();

    // ArrowDown moves to Heading 2, Enter triggers selection
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1].getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(window, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("paragraph.heading2", { from: 1, to: 3 });

    // Escape closes menu cleanly
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders SelectionToolbar with active mark highlights, executes actions, and preserves selection on mousedown", () => {
    const onExecute = vi.fn();
    render(
      <SelectionToolbar
        state={{
          anchorRect: { top: 180, bottom: 204, left: 200, right: 320 },
          marks: {
            bold: true,
            italic: false,
            strike: false,
            highlight: true,
            inlineCode: false,
            link: false,
          },
        }}
        onExecute={onExecute}
      />,
    );

    const toolbar = screen.getByTestId("selection-toolbar");
    const mousedown = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    toolbar.dispatchEvent(mousedown);
    expect(mousedown.defaultPrevented).toBe(true);

    expect(screen.getByTestId("sel-btn-bold").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("sel-btn-italic").getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByTestId("sel-btn-highlight").getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByTestId("sel-btn-italic"));
    expect(onExecute).toHaveBeenCalledWith("format.italic");

    fireEvent.click(screen.getByTestId("sel-btn-link"));
    expect(onExecute).toHaveBeenCalledWith("format.link");
  });

  it("toggles selectionToolbar preference in AppearanceTab", async () => {
    render(<AppearanceTab userThemes={[]} onRefreshThemes={() => {}} />);

    const toggle = screen.getByTestId("selection-toolbar-toggle");
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(toggle);
    await waitFor(() => {
      expect(useSettingsStore.getState().selectionToolbar).toBe(false);
      expect(toggle.getAttribute("aria-checked")).toBe("false");
    });
  });
});
