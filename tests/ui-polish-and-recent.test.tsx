// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Tooltip } from "@/components/common/Tooltip";
import { Statusbar } from "@/components/statusbar/Statusbar";
import { Titlebar } from "@/components/titlebar/Titlebar";
import { useEditorStore } from "@/stores/editorStore";
import { useRecentStore } from "@/stores/recentStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

describe("UI aesthetics polish & RecentSubmenu portal regressions", () => {
  const originalRefreshRecent = useRecentStore.getState().refreshRecent;
  const originalClearRecent = useRecentStore.getState().clearRecent;

  beforeEach(async () => {
    await useSettingsStore.getState().setLocaleSetting("zh-CN");
    await useSettingsStore.getState().setCompactTitlebar(false);
    await useSettingsStore.getState().setSidebarOpen(false);
    useEditorStore.getState().newDocument();
    useEditorStore.setState({
      platform: "windows",
      mode: "wysiwyg",
      focusMode: false,
      typewriterMode: false,
    });
    useWorkspaceStore.setState({ tree: null, rootPath: null });
    const seededData = {
      files: [{ path: "/notes/alpha.md", name: "alpha.md", lastOpenedMs: 1700000000000 }],
      workspaces: [{ path: "/notes", name: "notes", lastOpenedMs: 1700000000000 }],
      lastFile: "/notes/alpha.md",
      lastWorkspace: "/notes",
    };
    useRecentStore.setState({
      ...seededData,
      loaded: true,
      refreshRecent: vi.fn(async () => seededData),
      clearRecent: vi.fn(async () => {}),
    });
  });

  afterEach(async () => {
    cleanup();
    vi.useRealTimers();
    useRecentStore.setState({
      refreshRecent: originalRefreshRecent,
      clearRecent: originalClearRecent,
    });
    await useSettingsStore.getState().setLocaleSetting("system");
  });

  it("renders RecentSubmenu via document.body portal outside overflow-y-auto menu in classic & compact titlebars", () => {
    const noop = () => {};
    render(
      <Titlebar
        onOpenFind={noop}
        onOpenReplace={noop}
        onOpenWorkspaceSearch={noop}
        onExecuteCommand={noop}
      />,
    );

    // Open File menu in classic mode
    fireEvent.click(screen.getByRole("menuitem", { name: "文件" }));
    const recentTrigger = screen.getByTestId("recent-submenu-trigger");
    fireEvent.mouseEnter(recentTrigger);

    const submenuPanel = screen.getByTestId("recent-submenu-panel");
    expect(submenuPanel.parentElement).toBe(document.body);
    expect(screen.getByRole("menuitem", { name: "alpha.md" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "notes" })).toBeTruthy();

    // Clicking inside portaled submenu must NOT be dismissed by Titlebar's outside mousedown listener before click runs
    const clearBtn = screen.getByRole("menuitem", { name: "清空最近记录" });
    fireEvent.mouseDown(clearBtn);
    expect(screen.getByTestId("recent-submenu-panel")).toBeTruthy();
    fireEvent.click(clearBtn);
    expect(screen.queryByTestId("recent-submenu-panel")).toBeNull();
  });

  it("renders RecentSubmenu portal cleanly in compact titlebar mode too", async () => {
    await useSettingsStore.getState().setCompactTitlebar(true);
    const noop = () => {};
    render(
      <Titlebar
        onOpenFind={noop}
        onOpenReplace={noop}
        onOpenWorkspaceSearch={noop}
        onExecuteCommand={noop}
      />,
    );

    fireEvent.click(screen.getByTestId("compact-menu-trigger"));
    fireEvent.click(screen.getByTestId("recent-submenu-trigger"));

    const submenuPanel = screen.getByTestId("recent-submenu-panel");
    expect(submenuPanel.parentElement).toBe(document.body);
    expect(screen.getByRole("menuitem", { name: "alpha.md" })).toBeTruthy();
  });

  it("hides duplicate document filename in Titlebar when multiple tabs are open and shows workspace name if present", () => {
    const noop = () => {};
    render(
      <Titlebar
        onOpenFind={noop}
        onOpenReplace={noop}
        onOpenWorkspaceSearch={noop}
        onExecuteCommand={noop}
      />,
    );

    // Single document: center title visible
    expect(screen.getByTestId("titlebar-doc-title")).toBeTruthy();

    // Open a second tab: duplicate doc title disappears
    act(() => {
      useEditorStore.getState().openNewTab();
    });
    expect(screen.queryByTestId("titlebar-doc-title")).toBeNull();
    expect(screen.queryByTestId("titlebar-workspace-name")).toBeNull();

    // With a workspace open, subtle workspace folder name appears in center drag area
    act(() => {
      useWorkspaceStore.setState({
        rootPath: "/notes",
        tree: { name: "MyNotes", path: "/notes", isDir: true, children: [] },
      });
    });
    expect(screen.getByTestId("titlebar-workspace-name").textContent).toBe("MyNotes");
  });

  it("wires bottom-corner minimalist Statusbar controls for sidebar, source, and stats popover without extra mode clutter", async () => {
    render(<Statusbar />);

    const sidebarBtn = screen.getByTestId("status-sidebar-toggle");
    const sourceBtn = screen.getByTestId("status-source-toggle");

    expect(screen.queryByTestId("status-focus-toggle")).toBeNull();
    expect(screen.queryByTestId("status-typewriter-toggle")).toBeNull();
    expect(screen.queryByTestId("status-focus-active")).toBeNull();
    expect(screen.queryByTestId("status-typewriter-active")).toBeNull();

    // Active-only quiet badges appear when Focus / Typewriter Mode are enabled and exit on click
    act(() => {
      useEditorStore.setState({ focusMode: true, typewriterMode: true });
    });
    const focusChip = screen.getByTestId("status-focus-active");
    const typewriterChip = screen.getByTestId("status-typewriter-active");
    fireEvent.click(focusChip);
    expect(useEditorStore.getState().focusMode).toBe(false);
    expect(screen.queryByTestId("status-focus-active")).toBeNull();
    fireEvent.click(typewriterChip);
    expect(useEditorStore.getState().typewriterMode).toBe(false);
    expect(screen.queryByTestId("status-typewriter-active")).toBeNull();

    expect(sidebarBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(sidebarBtn);
    await vi.waitFor(() => {
      expect(useSettingsStore.getState().sidebarOpen).toBe(true);
    });

    expect(sourceBtn.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(sourceBtn);
    expect(useEditorStore.getState().mode).toBe("source");
    fireEvent.click(sourceBtn);
    expect(useEditorStore.getState().mode).toBe("wysiwyg");

    // Stats popover opens on word-count trigger and closes on Escape
    fireEvent.click(screen.getByTestId("status-stats-trigger"));
    expect(screen.getByTestId("status-stats-popover")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("status-stats-popover")).toBeNull();
  });

  it("displays and dismisses custom Tooltip via portal with delay and Escape guard", () => {
    vi.useFakeTimers();
    render(
      <Tooltip label="显示 / 隐藏侧边栏" shortcut="Ctrl+Shift+L" delayMs={200}>
        <button type="button">Toggle</button>
      </Tooltip>,
    );

    const btn = screen.getByRole("button", { name: "Toggle" });
    fireEvent.mouseEnter(btn);
    expect(screen.queryByTestId("taut-tooltip")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(220);
    });
    const tip = screen.getByTestId("taut-tooltip");
    expect(tip.parentElement).toBe(document.body);
    expect(tip.textContent).toContain("显示 / 隐藏侧边栏");
    expect(tip.textContent).toContain("Ctrl+Shift+L");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("taut-tooltip")).toBeNull();
  });
});
