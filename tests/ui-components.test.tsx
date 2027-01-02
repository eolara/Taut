// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorContextMenu } from "@/components/editor/EditorContextMenu";
import { FindReplaceBar } from "@/components/editor/FindReplaceBar";
import { BLOCK_COPY_EVENT, BLOCK_DELETE_EVENT } from "@/components/editor/milkdown/blockNodeUtils";
import { TableToolbar } from "@/components/editor/TableToolbar";
import { QuickOpenModal } from "@/components/quick-open/QuickOpenModal";
import { ShortcutsTab } from "@/components/settings/ShortcutsTab";
import { useRecentStore } from "@/stores/recentStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

describe("Core interactive UI components", () => {
  beforeAll(() => {
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = () => {};
    }
  });

  beforeEach(() => {
    useSettingsStore.getState().closeQuickOpen();
    useWorkspaceStore.setState({ rootPath: null, tree: null });
    useRecentStore.getState().setRecentData({
      files: [],
      workspaces: [],
      lastFile: null,
      lastWorkspace: null,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("FindReplaceBar toggles flags, fires replace callbacks, and closes on window Escape when no dialog is open", () => {
    const onClose = vi.fn();
    const onToggleReplace = vi.fn();
    const onSearchChange = vi.fn();
    const onReplaceCurrent = vi.fn();
    const onReplaceAll = vi.fn();

    render(
      <FindReplaceBar
        open
        showReplace
        mode="source"
        content={"Alpha beta alpha\n"}
        wysiwygSummary={null}
        onClose={onClose}
        onToggleReplace={onToggleReplace}
        onSearchChange={onSearchChange}
        onReplaceCurrent={onReplaceCurrent}
        onReplaceAll={onReplaceAll}
      />,
    );

    const inputs = screen.getAllByRole("textbox");
    expect(inputs.length).toBe(2);

    fireEvent.change(inputs[0], { target: { value: "alpha" } });
    expect(screen.getByText("1 / 2")).not.toBeNull();

    // Toggle case sensitivity -> drops match count to 1
    const caseBtn = screen.getByRole("button", { name: /Case|区分大小写/i });
    fireEvent.click(caseBtn);
    expect(caseBtn.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByText("1 / 1")).not.toBeNull();

    // Enter replacement and trigger Replace
    fireEvent.change(inputs[1], { target: { value: "gamma" } });
    fireEvent.keyDown(inputs[1], { key: "Enter" });
    expect(onReplaceCurrent).toHaveBeenCalledTimes(1);

    // Window-level Escape closes bar even if focus is on document.body (e.g. after last-match button disables)
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("EditorContextMenu renders contextual block copy/delete items and dispatches custom block events", () => {
    const blockEl = document.createElement("div");
    const onDeleteEvent = vi.fn();
    const onCopyEvent = vi.fn();
    blockEl.addEventListener(BLOCK_DELETE_EVENT, onDeleteEvent);
    blockEl.addEventListener(BLOCK_COPY_EVENT, onCopyEvent);

    const onClose = vi.fn();
    const onExecute = vi.fn();

    render(
      <EditorContextMenu
        position={{ x: 100, y: 100, blockTarget: { kind: "codeBlock", element: blockEl } }}
        modKey="Ctrl"
        onClose={onClose}
        onExecute={onExecute}
      />,
    );

    const copyBtn = screen.getByRole("menuitem", { name: /Copy Code|复制代码/i });
    fireEvent.click(copyBtn);
    expect(onCopyEvent).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    const deleteBtn = screen.getByRole("menuitem", { name: /Delete Code Block|删除代码块/i });
    fireEvent.click(deleteBtn);
    expect(onDeleteEvent).toHaveBeenCalledTimes(1);
  });

  it("TableToolbar starts as a subtle corner trigger and EditorContextMenu exposes full table actions", () => {
    useSettingsStore.setState({ localeSetting: "en", locale: "en" });
    const onToggle = vi.fn();
    const onExecute = vi.fn();
    const pos = {
      rightEdge: 820,
      minLeft: 16,
      tableTop: 200,
      minTop: 48,
      activeAlign: "center" as const,
    };

    const { rerender } = render(
      <TableToolbar
        position={pos}
        expanded={false}
        onToggleExpanded={onToggle}
        onExecute={onExecute}
      />,
    );

    const trigger = screen.getByTestId("table-toolbar-trigger");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("toolbar")).toBeNull();

    fireEvent.click(trigger);
    expect(onToggle).toHaveBeenCalledTimes(1);

    rerender(
      <TableToolbar
        position={pos}
        expanded={true}
        onToggleExpanded={onToggle}
        onExecute={onExecute}
      />,
    );
    expect(screen.getByRole("toolbar")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Insert row below" }));
    expect(onExecute).toHaveBeenCalledWith("table.addRowAfter");

    cleanup();

    const tableEl = document.createElement("table");
    const onClose = vi.fn();
    render(
      <EditorContextMenu
        position={{
          x: 120,
          y: 120,
          blockTarget: { kind: "table", element: tableEl, tableAlign: "center" },
        }}
        modKey="Ctrl"
        onClose={onClose}
        onExecute={onExecute}
      />,
    );

    expect(screen.getByRole("menuitem", { name: "Insert row above" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Insert column right" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Align center" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Insert column right" }));
    expect(onExecute).toHaveBeenCalledWith("table.addColAfter");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("QuickOpenModal filters workspace & recent candidates with fuzzy matching and closes on Escape", async () => {
    useWorkspaceStore.setState({
      rootPath: "D:/notes",
      tree: {
        name: "notes",
        path: "D:/notes",
        isDir: true,
        children: [
          {
            name: "architecture.md",
            path: "D:/notes/architecture.md",
            isDir: false,
          },
          {
            name: "roadmap.md",
            path: "D:/notes/roadmap.md",
            isDir: false,
          },
        ],
      },
    });
    useSettingsStore.getState().openQuickOpen();

    await act(async () => {
      render(<QuickOpenModal />);
      await Promise.resolve();
    });

    const input = screen.getByRole("textbox");
    expect(screen.getAllByText("architecture.md").length).toBeGreaterThan(0);
    expect(screen.getAllByText("roadmap.md").length).toBeGreaterThan(0);

    fireEvent.change(input, { target: { value: "arch" } });
    expect(screen.queryAllByText("roadmap.md").length).toBe(0);
    expect(screen.getAllByText(/architecture\.md|a/).length).toBeGreaterThan(0);

    fireEvent.keyDown(input, { key: "Escape" });
    expect(useSettingsStore.getState().quickOpenOpen).toBe(false);
  });

  it("ShortcutsTab records custom bindings, enforces heading4 & system conflict guards, and resets cleanly", async () => {
    useSettingsStore.setState({ localeSetting: "en", locale: "en", shortcutOverrides: {} });
    const { container } = render(<ShortcutsTab />);

    const newDocBtn = container.querySelector('[data-shortcut-id="newDocument"]') as HTMLElement;
    const h4Btn = container.querySelector('[data-shortcut-id="heading4"]') as HTMLElement;
    expect(newDocBtn).toBeTruthy();
    expect(h4Btn).toBeTruthy();
    expect(h4Btn.textContent).toBe("Ctrl+4");

    // Bare letter triggers invalid-combo hint while keeping recording active; Esc cancels cleanly
    fireEvent.click(newDocBtn);
    fireEvent.keyDown(window, { code: "KeyA", key: "a" });
    expect(screen.getByRole("status").textContent).toMatch(/F1–F12/i);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(newDocBtn.getAttribute("aria-pressed")).toBe("false");

    // Recording Ctrl+4 triggers conflict against heading4; clicking Replace unbinds heading4
    fireEvent.click(newDocBtn);
    fireEvent.keyDown(window, { ctrlKey: true, code: "Digit4", key: "4" });
    expect(screen.getByTestId("shortcut-conflict-banner")).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByTestId("shortcut-conflict-replace"));
      await Promise.resolve();
    });
    expect(useSettingsStore.getState().shortcutOverrides).toEqual({
      newDocument: "{mod}+4",
      heading4: "",
    });
    expect(h4Btn.textContent).toBe("Unset");

    // Single-item reset on heading4 detects conflict with newDocument instead of duplicating Ctrl+4
    const h4ResetBtn = container.querySelector('[data-shortcut-reset="heading4"]') as HTMLElement;
    expect(h4ResetBtn).toBeTruthy();
    fireEvent.click(h4ResetBtn);
    expect(screen.getByTestId("shortcut-conflict-banner")).toBeTruthy();

    // Reset All restores every shortcut cleanly
    await act(async () => {
      fireEvent.click(screen.getByTestId("shortcuts-reset-all"));
      await Promise.resolve();
    });
    expect(useSettingsStore.getState().shortcutOverrides).toEqual({});
    expect(h4Btn.textContent).toBe("Ctrl+4");
  });

  it("EditorContextMenu dismisses on blur, resize, and capture-phase Escape without leaking to bubble listeners", () => {
    const onClose = vi.fn();
    const onExecute = vi.fn();
    const bubbleSpy = vi.fn();
    window.addEventListener("keydown", bubbleSpy);

    try {
      render(
        <EditorContextMenu
          position={{ x: 100, y: 100 }}
          modKey="Ctrl"
          onClose={onClose}
          onExecute={onExecute}
        />,
      );

      fireEvent.keyDown(window, { key: "Escape" });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(bubbleSpy).not.toHaveBeenCalled();

      fireEvent(window, new Event("blur"));
      expect(onClose).toHaveBeenCalledTimes(2);

      fireEvent(window, new Event("resize"));
      expect(onClose).toHaveBeenCalledTimes(3);
    } finally {
      window.removeEventListener("keydown", bubbleSpy);
    }
  });
});
