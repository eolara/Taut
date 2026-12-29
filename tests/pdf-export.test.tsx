// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PdfExportModal } from "@/components/export/PdfExportModal";
import {
  buildPdfDynamicPageCss,
  collectPdfOutlineItems,
  compilePdfMarginBoxContent,
  exportPrintToPdf,
} from "@/services/export-actions";
import { useEditorStore } from "@/stores/editorStore";
import { getDefaultSettings, mergeSettingsPatch } from "@/stores/settings-schema";
import { useSettingsStore } from "@/stores/settingsStore";

afterEach(() => {
  cleanup();
  useSettingsStore.setState({
    pdfExportOpen: false,
    pdfPaperSize: "a4",
    pdfOrientation: "portrait",
    pdfMarginPreset: "default",
    pdfPrintBackground: true,
    pdfShowHeaderFooter: false,
    pdfHeaderTemplate: "{title}",
    pdfFooterTemplate: "{page} / {pages}",
    pdfPageBreakBeforeH1: false,
    pdfIncludeBookmarks: true,
    pdfForceLightPaper: true,
  });
  document.documentElement.classList.remove("taut-exporting-pdf");
  delete document.documentElement.dataset.pdfLightPaper;
  document.getElementById("taut-pdf-page-style")?.remove();
});

beforeEach(() => {
  useSettingsStore.setState({
    localeSetting: "en",
    locale: "en",
    pdfExportOpen: false,
  });
});

describe("Native PDF export presets & modal", () => {
  it("generates accurate dynamic @page print CSS for paper sizes, orientations, and margins", () => {
    const css = buildPdfDynamicPageCss({
      paperSize: "letter",
      orientation: "landscape",
      marginPreset: "wide",
      printBackground: false,
      showHeaderFooter: false,
      forceLightPaper: true,
    });
    expect(css).toContain("size: Letter landscape;");
    expect(css).toContain("margin: 25.4mm;");
    expect(css).toContain("print-color-adjust: economy !important;");

    const compactA4 = buildPdfDynamicPageCss(
      {
        paperSize: "a4",
        orientation: "portrait",
        marginPreset: "compact",
        printBackground: true,
        showHeaderFooter: true,
        headerTemplate: "{title} · {date}",
        footerTemplate: "Page {page} / {pages}",
        pageBreakBeforeH1: true,
        includeBookmarks: true,
        forceLightPaper: false,
      },
      { title: 'Report "2026"', date: "2026-12-29" },
    );
    expect(compactA4).toContain("size: A4 portrait;");
    expect(compactA4).toContain("margin: 12mm 10mm;");
    expect(compactA4).toContain("print-color-adjust: exact !important;");
    expect(compactA4).toContain("@top-center");
    expect(compactA4).toContain('Report \\"2026\\" · 2026-12-29');
    expect(compactA4).toContain("@bottom-center");
    expect(compactA4).toContain('"Page " counter(page) " / " counter(pages)');
    expect(compactA4).toContain("break-before: page;");

    expect(compilePdfMarginBoxContent("{page}/{pages}", { title: "Doc", date: "2026-01-01" })).toBe(
      'counter(page) "/" counter(pages)',
    );
    // Single-pass template expansion must NOT re-expand `{page}` or `{date}` inside a document title
    expect(
      compilePdfMarginBoxContent("{title} — {page}", {
        title: "API {page} & {date} Spec",
        date: "2026-12-29",
      }),
    ).toBe('"API {page} & {date} Spec — " counter(page)');
  });

  it("accumulates multi-page chapter spans monotonically in PDF bookmarks when pageBreakBeforeH1 is enabled", () => {
    const editorHost = document.createElement("div");
    editorHost.className = "taut-editor";
    const pm = document.createElement("div");
    pm.className = "ProseMirror";
    editorHost.appendChild(pm);
    document.body.appendChild(editorHost);

    const rectAt = (top: number) =>
      ({
        top,
        bottom: top + 30,
        left: 0,
        right: 600,
        width: 600,
        height: 30,
        x: 0,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;

    pm.getBoundingClientRect = () => rectAt(0);

    const addHeading = (tag: "h1" | "h2", text: string, top: number) => {
      const h = document.createElement(tag);
      h.textContent = text;
      h.getBoundingClientRect = () => rectAt(top);
      pm.appendChild(h);
    };

    // A4 portrait default margins (18mm top/bottom) -> printableHeightPx ≈ 986.5 px
    addHeading("h1", "Chapter One", 0);
    addHeading("h2", "Section 1.1 Near End", 3100); // localPage = 3 -> pageIndex 3
    addHeading("h1", "Chapter Two", 3200); // forces page break AFTER page 3 -> pageIndex 4
    addHeading("h1", "Chapter Three", 3400); // forces page break AFTER page 4 -> pageIndex 5

    try {
      const items = collectPdfOutlineItems({
        paperSize: "a4",
        orientation: "portrait",
        marginPreset: "default",
        printBackground: true,
        showHeaderFooter: false,
        pageBreakBeforeH1: true,
        includeBookmarks: true,
        forceLightPaper: true,
      });
      expect(items.map((i) => ({ title: i.title, pageIndex: i.pageIndex }))).toEqual([
        { title: "Chapter One", pageIndex: 0 },
        { title: "Section 1.1 Near End", pageIndex: 3 },
        { title: "Chapter Two", pageIndex: 4 },
        { title: "Chapter Three", pageIndex: 5 },
      ]);
    } finally {
      editorHost.remove();
    }
  });

  it("validates and merges PDF preset settings while falling back safely on invalid values", () => {
    const defaults = getDefaultSettings();
    const merged = mergeSettingsPatch(defaults, {
      pdfPaperSize: "legal",
      pdfOrientation: "landscape",
      pdfMarginPreset: "none",
      pdfPrintBackground: false,
      pdfShowHeaderFooter: true,
      pdfForceLightPaper: false,
    });
    expect(merged.pdfPaperSize).toBe("legal");
    expect(merged.pdfOrientation).toBe("landscape");
    expect(merged.pdfMarginPreset).toBe("none");
    expect(merged.pdfPrintBackground).toBe(false);
    expect(merged.pdfShowHeaderFooter).toBe(true);
    expect(merged.pdfForceLightPaper).toBe(false);

    const sanitized = mergeSettingsPatch(defaults, {
      pdfPaperSize: "a3-invalid",
      pdfOrientation: "diagonal",
      pdfMarginPreset: "huge",
    });
    expect(sanitized.pdfPaperSize).toBe("a4");
    expect(sanitized.pdfOrientation).toBe("portrait");
    expect(sanitized.pdfMarginPreset).toBe("default");
  });

  it("renders PdfExportModal, updates persisted presets, handles desktop-only notice, and closes on Escape", async () => {
    useSettingsStore.getState().openPdfExport();
    render(<PdfExportModal />);

    const dialog = screen.getByRole("dialog", { name: "Export PDF" });
    expect(dialog).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Letter" }));
    fireEvent.click(screen.getByRole("button", { name: "Landscape" }));
    fireEvent.click(screen.getByRole("button", { name: "Compact" }));

    await waitFor(() => {
      const s = useSettingsStore.getState();
      expect(s.pdfPaperSize).toBe("letter");
      expect(s.pdfOrientation).toBe("landscape");
      expect(s.pdfMarginPreset).toBe("compact");
    });

    // Clicking Export PDF outside Tauri desktop surfaces clear desktop-only notice inside modal
    fireEvent.click(screen.getByRole("button", { name: "Export PDF…" }));
    await waitFor(() => {
      expect(screen.getByText(/desktop application/i)).toBeTruthy();
    });

    // Escape closes the modal cleanly
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => {
      expect(useSettingsStore.getState().pdfExportOpen).toBe(false);
    });
  });

  it("applies light-paper override during system print and restores dark theme cleanly afterward", async () => {
    document.documentElement.dataset.theme = "taut-dark";
    let themeDuringPrint = "";
    let lightFlagDuringPrint = "";
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {
      themeDuringPrint = document.documentElement.dataset.theme ?? "";
      lightFlagDuringPrint = document.documentElement.dataset.pdfLightPaper ?? "";
    });

    try {
      await exportPrintToPdf({
        paperSize: "a4",
        orientation: "portrait",
        marginPreset: "default",
        printBackground: true,
        showHeaderFooter: false,
        forceLightPaper: true,
      });
      expect(printSpy).toHaveBeenCalledTimes(1);
      expect(themeDuringPrint).toBe("github");
      expect(lightFlagDuringPrint).toBe("true");
      expect(document.documentElement.dataset.theme).toBe("taut-dark");
      expect(document.documentElement.dataset.pdfLightPaper).toBeUndefined();
      expect(document.getElementById("taut-pdf-page-style")).toBeNull();
    } finally {
      printSpy.mockRestore();
      delete document.documentElement.dataset.theme;
    }
  });

  it("displays macOS continuous-PDF notice and disables unsupported layout presets while keeping light-paper toggle active", () => {
    const prevPlatform = useEditorStore.getState().platform;
    useEditorStore.setState({ platform: "macos" });
    useSettingsStore.getState().openPdfExport();

    try {
      render(<PdfExportModal />);
      expect(screen.getByRole("note").textContent).toMatch(/WKWebView|continuous page/i);
      expect((screen.getByRole("button", { name: "Letter" }) as HTMLButtonElement).disabled).toBe(
        true,
      );
      expect(
        (screen.getByRole("button", { name: "Landscape" }) as HTMLButtonElement).disabled,
      ).toBe(true);
      const lightPaperCheckbox = screen.getByRole("checkbox", {
        name: /Use light paper in dark themes/i,
      }) as HTMLInputElement;
      expect(lightPaperCheckbox.disabled).toBe(false);
    } finally {
      cleanup();
      useEditorStore.setState({ platform: prevPlatform });
    }
  });
});
