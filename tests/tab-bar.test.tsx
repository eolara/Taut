// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TabBar } from "@/components/tabs/TabBar";
import { closeTabsByScopeWithGuard } from "@/services/document-actions";
import * as tauriApi from "@/services/tauri-api";
import { useDialogStore } from "@/stores/dialogStore";
import { useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";

function openSampleTabs(names: string[]): void {
  useEditorStore.getState().newDocument();
  for (const name of names) {
    useEditorStore.getState().loadDocument(
      {
        path: `D:/docs/${name}`,
        fileName: name,
        content: `# ${name}\n`,
        mtimeMs: 1,
        lineEnding: "lf",
        hasBom: false,
        assetToken: `tok-${name}`,
      },
      { openInNewTab: true },
    );
  }
}

describe("TabBar VS Code-style context menu & guarded batch closing", () => {
  beforeEach(async () => {
    useEditorStore.getState().newDocument();
    useEditorStore.setState({ closedTabs: [] });
    await useSettingsStore.getState().setLocaleSetting("en");
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    useEditorStore.getState().newDocument();
    useEditorStore.setState({ closedTabs: [] });
    await useSettingsStore.getState().setLocaleSetting("system");
  });

  it("opens on right-click, disables impossible directional actions, and dismisses on Escape or outside click", () => {
    openSampleTabs(["alpha.md", "beta.md", "gamma.md"]);
    render(<TabBar />);

    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(3);

    // Right-click first tab -> Close to the Left disabled, Close to the Right enabled
    fireEvent.contextMenu(tabs[0], { clientX: 60, clientY: 20 });
    expect(screen.getByTestId("tab-context-menu")).toBeTruthy();
    expect((screen.getByTestId("tab-menu-close-left") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId("tab-menu-close-right") as HTMLButtonElement).disabled).toBe(false);

    // Escape dismisses menu cleanly
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("tab-context-menu")).toBeNull();

    // Right-click last tab -> Close to the Right disabled, Close to the Left enabled
    fireEvent.contextMenu(tabs[2], { clientX: 280, clientY: 20 });
    expect((screen.getByTestId("tab-menu-close-left") as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByTestId("tab-menu-close-right") as HTMLButtonElement).disabled).toBe(true);

    // Clicking outside dismisses menu
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId("tab-context-menu")).toBeNull();
  });

  it("closes tabs to the right, to the left, others, saved, and all via context menu actions", async () => {
    openSampleTabs(["one.md", "two.md", "three.md", "four.md", "five.md"]);
    render(<TabBar />);

    // Right-click "three.md" -> Close to the Right removes four.md and five.md
    let tabs = screen.getAllByRole("tab");
    fireEvent.contextMenu(tabs[2], { clientX: 200, clientY: 20 });
    fireEvent.click(screen.getByTestId("tab-menu-close-right"));

    await waitFor(() => {
      expect(useEditorStore.getState().tabs.map((t) => t.title)).toEqual([
        "one.md",
        "two.md",
        "three.md",
      ]);
      expect(useEditorStore.getState().activeTabId).toBe(useEditorStore.getState().tabs[2].id);
    });

    // Right-click "two.md" -> Close to the Left removes one.md while keeping three.md active
    tabs = screen.getAllByRole("tab");
    fireEvent.contextMenu(tabs[1], { clientX: 140, clientY: 20 });
    fireEvent.click(screen.getByTestId("tab-menu-close-left"));

    await waitFor(() => {
      expect(useEditorStore.getState().tabs.map((t) => t.title)).toEqual(["two.md", "three.md"]);
      expect(useEditorStore.getState().title).toBe("three.md");
    });

    // Mark two.md dirty, open six.md (clean) -> Close Saved keeps only dirty two.md
    act(() => {
      const twoId = useEditorStore.getState().tabs[0].id;
      useEditorStore.getState().updateTabContent(twoId, "# two modified\n");
      useEditorStore.getState().loadDocument(
        {
          path: "D:/docs/six.md",
          fileName: "six.md",
          content: "# six\n",
          mtimeMs: 1,
          lineEnding: "lf",
          hasBom: false,
          assetToken: "tok-six",
        },
        { openInNewTab: true },
      );
    });
    expect(useEditorStore.getState().tabs.map((t) => t.title)).toEqual([
      "two.md",
      "three.md",
      "six.md",
    ]);

    tabs = screen.getAllByRole("tab");
    fireEvent.contextMenu(tabs[2], { clientX: 220, clientY: 20 });
    fireEvent.click(screen.getByTestId("tab-menu-close-saved"));

    await waitFor(() => {
      expect(useEditorStore.getState().tabs.map((t) => t.title)).toEqual(["two.md"]);
      expect(useEditorStore.getState().isDirty).toBe(true);
    });
  });

  it("closes others relative to an inactive tab and copies file path with notice", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });

    openSampleTabs(["a.md", "b.md", "c.md"]);
    render(<TabBar />);

    const tabs = screen.getAllByRole("tab");
    // Copy path on b.md
    fireEvent.contextMenu(tabs[1], { clientX: 120, clientY: 20 });
    fireEvent.click(screen.getByTestId("tab-menu-copy-path"));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("D:/docs/b.md");
      expect(useEditorStore.getState().notice?.kind).toBe("info");
    });

    // Close Others on inactive b.md leaves only b.md active
    fireEvent.contextMenu(tabs[1], { clientX: 120, clientY: 20 });
    fireEvent.click(screen.getByTestId("tab-menu-close-others"));

    await waitFor(() => {
      expect(useEditorStore.getState().tabs.map((t) => t.title)).toEqual(["b.md"]);
      expect(useEditorStore.getState().title).toBe("b.md");
    });
  });

  it("aborts batch close atomically without closing any tab if user cancels an unsaved prompt", async () => {
    openSampleTabs(["keep.md", "dirty1.md", "clean.md", "dirty2.md"]);
    const [keepTab, dirty1, , dirty2] = useEditorStore.getState().tabs;
    useEditorStore.getState().updateTabContent(dirty1.id, "# edited 1\n");
    useEditorStore.getState().updateTabContent(dirty2.id, "# edited 2\n");
    useEditorStore.getState().switchTab(keepTab.id);

    // User clicks "Don't Save" on dirty1, then "Cancel" on dirty2 -> entire batch aborts!
    const confirmSpy = vi
      .spyOn(tauriApi, "confirmUnsavedChanges")
      .mockResolvedValueOnce("discard")
      .mockResolvedValueOnce("cancel");

    const ok = await closeTabsByScopeWithGuard(keepTab.id, "right", (k) => k);
    expect(ok).toBe(false);
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    // Zero tabs closed; both dirty tabs and clean tab remain safely open
    expect(useEditorStore.getState().tabs.map((t) => t.title)).toEqual([
      "keep.md",
      "dirty1.md",
      "clean.md",
      "dirty2.md",
    ]);

    // When user confirms all dirty prompts ("discard"), all right-side tabs close atomically
    confirmSpy.mockReset();
    confirmSpy.mockResolvedValue("discard");
    useEditorStore.getState().switchTab(keepTab.id);
    const ok2 = await closeTabsByScopeWithGuard(keepTab.id, "right", (k) => k);
    expect(ok2).toBe(true);
    expect(useEditorStore.getState().tabs.map((t) => t.title)).toEqual(["keep.md"]);
    expect(useEditorStore.getState().activeTabId).toBe(keepTab.id);
  });

  it("pins the new-tab button outside the scrollable tablist, scrolls active tab into view, and dismisses menu when a modal opens", async () => {
    const scrollIntoViewMock = vi.fn();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    try {
      openSampleTabs(["one.md", "two.md", "three.md"]);
      render(<TabBar />);

      const tablist = screen.getByRole("tablist");
      const newTabBtn = screen.getByTestId("tab-new-button");
      expect(tablist.contains(newTabBtn)).toBe(false);
      expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });

      // Right-clicking blank outer tab bar area (to the right of +) suppresses native WebView menu
      const outerBar = tablist.parentElement as HTMLElement;
      const blankRightClick = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
      outerBar.dispatchEvent(blankRightClick);
      expect(blankRightClick.defaultPrevented).toBe(true);
      expect(screen.queryByTestId("tab-context-menu")).toBeNull();

      // Switching tabs scrolls the newly active tab into view
      scrollIntoViewMock.mockClear();
      act(() => {
        useEditorStore.getState().switchTab(useEditorStore.getState().tabs[0].id);
      });
      await waitFor(() => {
        expect(scrollIntoViewMock).toHaveBeenCalledWith({ block: "nearest", inline: "nearest" });
      });

      // Opening a global modal dismisses any open tab context menu
      const tabs = screen.getAllByRole("tab");
      fireEvent.contextMenu(tabs[0], { clientX: 60, clientY: 20 });
      expect(screen.getByTestId("tab-context-menu")).toBeTruthy();

      act(() => {
        useSettingsStore.getState().openSettings();
      });
      await waitFor(() => {
        expect(screen.queryByTestId("tab-context-menu")).toBeNull();
      });
      act(() => {
        useSettingsStore.getState().closeSettings();
      });

      // Local modals registered via dialogStore.registerLocalModal() also auto-dismiss tab context menu
      fireEvent.contextMenu(tabs[0], { clientX: 60, clientY: 20 });
      expect(screen.getByTestId("tab-context-menu")).toBeTruthy();

      let releaseLocalModal: (() => void) | null = null;
      act(() => {
        releaseLocalModal = useDialogStore.getState().registerLocalModal();
      });
      await waitFor(() => {
        expect(screen.queryByTestId("tab-context-menu")).toBeNull();
      });
      // Releasing twice stays idempotent and never drives localModalCount negative
      act(() => {
        releaseLocalModal?.();
        releaseLocalModal?.();
      });
      expect(useDialogStore.getState().localModalCount).toBe(0);
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });
});
