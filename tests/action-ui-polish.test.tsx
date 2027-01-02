// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NoticeToast } from "@/components/common/NoticeToast";
import { Switch } from "@/components/common/Switch";
import { EditorBanners } from "@/components/editor/EditorBanners";
import { PdfExportModal } from "@/components/export/PdfExportModal";
import { Titlebar } from "@/components/titlebar/Titlebar";
import * as tauriApi from "@/services/tauri-api";
import { useEditorStore } from "@/stores/editorStore";
import { useExportHistoryStore } from "@/stores/exportHistoryStore";
import { useRecentStore } from "@/stores/recentStore";
import { useSettingsStore } from "@/stores/settingsStore";

describe("Action / Export / Save / Import UI polish regressions", () => {
  beforeEach(async () => {
    await useSettingsStore.getState().setLocaleSetting("zh-CN");
    await useSettingsStore.getState().setCompactTitlebar(false);
    useSettingsStore.setState({ pdfExportOpen: false });
    useEditorStore.getState().newDocument();
    useEditorStore.setState({ platform: "windows", notice: null });
    useExportHistoryStore.setState({ records: {} });
    useRecentStore.setState({
      files: [{ path: "/notes/demo.md", name: "demo.md", lastOpenedMs: 1700000000000 }],
      workspaces: [],
      lastFile: "/notes/demo.md",
      lastWorkspace: null,
      loaded: true,
      refreshRecent: vi.fn(async () => ({
        files: [{ path: "/notes/demo.md", name: "demo.md", lastOpenedMs: 1700000000000 }],
        workspaces: [],
        lastFile: "/notes/demo.md",
        lastWorkspace: null,
      })),
    });
  });

  afterEach(async () => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    useEditorStore.setState({ notice: null });
    useSettingsStore.setState({ pdfExportOpen: false });
    await useSettingsStore.getState().setLocaleSetting("system");
  });

  it("Switch renders semantic role='switch', toggles on click, and honors disabled state", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Switch checked={false} onChange={onChange} aria-label="Sample Switch" />,
    );

    const sw = screen.getByRole("switch", { name: "Sample Switch" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);

    onChange.mockClear();
    rerender(
      <Switch checked={true} disabled={true} onChange={onChange} aria-label="Sample Switch" />,
    );
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect((sw as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(sw);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("PdfExportModal uses 5 unified role='switch' toggles and disables macOS-only layout switches", () => {
    useSettingsStore.setState({
      pdfExportOpen: true,
      pdfForceLightPaper: true,
      pdfIncludeBookmarks: true,
      pdfPageBreakBeforeH1: false,
      pdfPrintBackground: true,
      pdfShowHeaderFooter: false,
    });
    const { rerender } = render(<PdfExportModal />);

    const switches = screen.getAllByRole("switch");
    expect(switches).toHaveLength(5);
    expect(document.querySelectorAll('input[type="checkbox"]').length).toBe(0);

    fireEvent.click(switches[2]);
    expect(useSettingsStore.getState().pdfPageBreakBeforeH1).toBe(true);

    // On macOS, the 3 layout-dependent switches (H1 break, printBackground, header/footer) are disabled
    act(() => {
      useEditorStore.setState({ platform: "macos" });
    });
    rerender(<PdfExportModal />);
    const macSwitches = screen.getAllByRole("switch") as HTMLButtonElement[];
    expect(macSwitches[0].disabled).toBe(false);
    expect(macSwitches[1].disabled).toBe(false);
    expect(macSwitches[2].disabled).toBe(true);
    expect(macSwitches[3].disabled).toBe(true);
    expect(macSwitches[4].disabled).toBe(true);
  });

  it("NoticeToast auto-dismisses success/info with hover pause, never auto-dismisses error/loading, and reveals desktop export paths safely", async () => {
    vi.useFakeTimers();
    vi.spyOn(tauriApi, "isTauriRuntime").mockReturnValue(true);
    const revealSpy = vi
      .spyOn(tauriApi, "revealInExplorer")
      .mockRejectedValueOnce(new Error("moved"));

    render(<NoticeToast />);
    expect(screen.queryByTestId("notice-toast")).toBeNull();

    // 1. Success notice with revealPath: hover pauses auto-dismiss, reveal button catches errors cleanly
    act(() => {
      useEditorStore.getState().showNotice({
        kind: "success",
        text: "已导出至 C:\\docs\\report.pdf",
        revealPath: "C:\\docs\\report.pdf",
      });
    });

    const toast = screen.getByTestId("notice-toast");
    expect(toast.getAttribute("role")).toBe("status");
    const revealBtn = screen.getByTestId("notice-toast-reveal");
    fireEvent.click(revealBtn);
    expect(revealSpy).toHaveBeenCalledWith("C:\\docs\\report.pdf");

    // Hover pauses dismissal even past 4500ms
    fireEvent.mouseEnter(toast);
    act(() => {
      vi.advanceTimersByTime(6000);
    });
    expect(screen.getByTestId("notice-toast")).toBeTruthy();

    // Leaving resumes timer and auto-dismisses after 4500ms
    fireEvent.mouseLeave(toast);
    act(() => {
      vi.advanceTimersByTime(4600);
    });
    expect(screen.queryByTestId("notice-toast")).toBeNull();

    // 2. Loading notice never auto-dismisses and hides close button
    act(() => {
      useEditorStore.getState().showNotice({ kind: "loading", text: "正在生成高清长图 (PNG)…" });
    });
    expect(screen.queryByTestId("notice-toast-close")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByTestId("notice-toast")).toBeTruthy();

    // 3. Error notice uses role="alert", never auto-dismisses, and closes manually
    act(() => {
      useEditorStore.getState().showNotice({ kind: "error", text: "导出失败" });
    });
    const errorToast = screen.getByTestId("notice-toast");
    expect(errorToast.getAttribute("role")).toBe("alert");
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByTestId("notice-toast")).toBeTruthy();
    fireEvent.click(screen.getByTestId("notice-toast-close"));
    expect(screen.queryByTestId("notice-toast")).toBeNull();
  });

  it("Titlebar ExportSubmenu renders in portal, hides previous-export rows without history, enforces mutual exclusion with Recent, and works in compact mode", async () => {
    const noop = () => {};
    render(
      <Titlebar
        onOpenFind={noop}
        onOpenReplace={noop}
        onOpenWorkspaceSearch={noop}
        onExecuteCommand={noop}
      />,
    );

    // Classic File menu -> Export submenu without prior export history
    fireEvent.click(screen.getByRole("menuitem", { name: "文件" }));
    fireEvent.mouseEnter(screen.getByTestId("export-submenu-trigger"));

    const exportPanel = screen.getByTestId("export-submenu-panel");
    expect(exportPanel.parentElement).toBe(document.body);
    expect(screen.queryByTestId("export-previous-settings")).toBeNull();
    expect(screen.queryByTestId("export-overwrite-previous")).toBeNull();

    // Hovering Recent immediately closes Export submenu (mutually exclusive)
    fireEvent.mouseEnter(screen.getByTestId("recent-submenu-trigger"));
    expect(screen.queryByTestId("export-submenu-panel")).toBeNull();
    expect(screen.getByTestId("recent-submenu-panel")).toBeTruthy();

    // Record an export history entry, re-open Export submenu -> previous-export rows appear at top
    const activeTabId = useEditorStore.getState().activeTabId;
    act(() => {
      useExportHistoryStore.getState().recordExport(null, activeTabId, {
        format: "pdf",
        targetPath: "D:\\exports\\spec.pdf",
      });
    });
    fireEvent.mouseEnter(screen.getByTestId("export-submenu-trigger"));
    expect(screen.queryByTestId("recent-submenu-panel")).toBeNull();
    expect(screen.getByTestId("export-previous-settings").textContent).toContain("PDF");
    expect(screen.getByTestId("export-overwrite-previous").textContent).toContain("spec.pdf");

    // mousedown inside portal must NOT close menu before click triggers openPdfExport
    const pdfBtn = screen.getByRole("menuitem", { name: "导出 PDF…" });
    fireEvent.mouseDown(pdfBtn);
    expect(screen.getByTestId("export-submenu-panel")).toBeTruthy();
    fireEvent.click(pdfBtn);
    expect(useSettingsStore.getState().pdfExportOpen).toBe(true);
    expect(screen.queryByTestId("export-submenu-panel")).toBeNull();

    // Verify compact hamburger titlebar mode opens ExportSubmenu cleanly too
    act(() => {
      useSettingsStore.setState({ pdfExportOpen: false });
    });
    await useSettingsStore.getState().setCompactTitlebar(true);
    fireEvent.click(screen.getByTestId("compact-menu-trigger"));
    fireEvent.click(screen.getByTestId("export-submenu-trigger"));
    expect(screen.getByTestId("export-submenu-panel")).toBeTruthy();
  });

  it("EditorBanners uses theme-aware primary & warning button classes for large-doc and external-conflict bars", () => {
    render(
      <EditorBanners
        externalConflict={{ path: "/notes/a.md", mtimeMs: 123 }}
        filePath="/notes/a.md"
        onDismissConflict={vi.fn()}
        imageNotice={null}
        onDismissImageNotice={vi.fn()}
        showAutoSourceBanner={false}
        showLargeDocPrompt={true}
        lineCount={12000}
        onSwitchMode={vi.fn()}
        onDismissLargeDocBanner={vi.fn()}
      />,
    );

    const reloadBtn = screen.getByRole("button", { name: "重新加载" });
    const switchSourceBtn = screen.getByRole("button", { name: "切换至源代码模式" });
    expect(reloadBtn.className).toContain("taut-btn-warn");
    expect(switchSourceBtn.className).toContain("taut-btn-primary");
  });
});
