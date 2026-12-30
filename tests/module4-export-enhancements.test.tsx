// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorContextMenu } from "@/components/editor/EditorContextMenu";
import { ExportTab } from "@/components/settings/ExportTab";
import { Titlebar } from "@/components/titlebar/Titlebar";
import { translate } from "@/i18n";
import { exportAndOverwritePrevious, exportWithPreviousSettings } from "@/services/export-actions";
import {
  buildLongImageSvgMarkup,
  inlineSameOriginFontUrlsInCss,
  resolveSafeRasterScale,
  serializeMathBlockSvg,
  serializeMermaidBlockSvg,
} from "@/services/image-export";
import { useEditorStore } from "@/stores/editorStore";
import { getExportFileName, useExportHistoryStore } from "@/stores/exportHistoryStore";
import { useRecentStore } from "@/stores/recentStore";
import { useSettingsStore } from "@/stores/settingsStore";

const tEn = (k: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
  translate("en", k, params);

describe("Module 4: Long-Image PNG, Single-Block SVG/PNG, and Re-Export/Overwrite", () => {
  beforeEach(async () => {
    useExportHistoryStore.getState().clearHistory();
    await useSettingsStore.getState().setLocaleSetting("en");
    await useSettingsStore.getState().setCompactTitlebar(false);
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    useExportHistoryStore.getState().clearHistory();
    await useSettingsStore.getState().setPngForceLightPaper(false);
    await useSettingsStore.getState().setLocaleSetting("system");
  });

  it("clamps rasterization scale safely for ultra-tall documents and preserves @2x for normal pages", () => {
    expect(resolveSafeRasterScale(888, 1800, 2)).toBe(2);
    expect(resolveSafeRasterScale(888, 12_000, 2)).toBeLessThanOrEqual(1.34);
    expect(resolveSafeRasterScale(888, 12_000, 2) * 12_000).toBeLessThanOrEqual(16_000);
    expect(resolveSafeRasterScale(8000, 8000, 2)).toBeLessThanOrEqual(1);
  });

  it("serializes rendered Mermaid diagrams into standalone SVG with padding, XML namespaces, and backdrop", () => {
    const emptyBlock = document.createElement("div");
    expect(serializeMermaidBlockSvg(emptyBlock)).toBeNull();

    const block = document.createElement("div");
    block.innerHTML =
      '<div class="taut-mermaid-preview"><svg viewBox="0 0 320 180"><g><rect width="100" height="40" /></g></svg></div>';

    const result = serializeMermaidBlockSvg(block, {
      backgroundColor: "#2e3440",
      padding: 20,
    });
    expect(result).not.toBeNull();
    expect(result?.width).toBe(360);
    expect(result?.height).toBe(220);
    expect(result?.svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(result?.svg).toContain('viewBox="-20 -20 360 220"');
    expect(result?.svg).toContain('fill="#2e3440"');
  });

  it("serializes rendered Math blocks into standalone SVG stripping .katex-mathml and escaping CDATA", async () => {
    const emptyMath = document.createElement("div");
    expect(await serializeMathBlockSvg(emptyMath)).toBeNull();

    const block = document.createElement("div");
    block.innerHTML =
      '<div class="taut-math-block-preview"><span class="katex-display"><span class="katex"><span class="katex-mathml">E=mc^2</span><span class="katex-html">E = mc²</span></span></span></div>';

    const result = await serializeMathBlockSvg(block, {
      backgroundColor: "#ffffff",
      textColor: "#1f2328",
      katexCss: ".katex > span { color: inherit; } /* ]]> */",
    });

    expect(result).not.toBeNull();
    expect(result?.svg).toContain("<foreignObject");
    expect(result?.svg).toContain("E = mc²");
    expect(result?.svg).not.toContain("E=mc^2");
    expect(result?.svg).toContain("]]]]><![CDATA[>");
  });

  it("builds valid XML long-image SVG markup with CDATA-safe theme CSS and inlines same-origin fonts only", async () => {
    const svg = buildLongImageSvgMarkup({
      serializedArticleXhtml:
        '<article xmlns="http://www.w3.org/1999/xhtml"><p>Hello</p></article>',
      themeCss: ".ProseMirror > p { color: #111; } /* ]]> */",
      width: 888,
      height: 600,
      paddingX: 44,
      paddingY: 48,
      backgroundColor: "#ffffff",
      textColor: "#1f2328",
    });
    expect(svg).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(svg).toContain('width="888" height="600"');
    expect(svg).toContain("]]]]><![CDATA[>");

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
    } as Response);

    const css =
      '@font-face { src: url("/assets/KaTeX_Main-Regular.woff2") format("woff2"); } ' +
      '@font-face { src: url("https://cdn.example.com/external.woff2") format("woff2"); }';
    const inlined = await inlineSameOriginFontUrlsInCss(css);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(inlined).toContain('url("data:font/woff2;base64,AQIDBA==")');
    expect(inlined).toContain("https://cdn.example.com/external.woff2");
  });

  it("tracks per-document export history and distinguishes re-export (with dialog) vs overwrite (direct atomic write)", async () => {
    expect(getExportFileName("D:\\docs\\quarterly-report.pdf")).toBe("quarterly-report.pdf");
    expect(getExportFileName("/Users/alice/notes.png")).toBe("notes.png");

    // No previous export -> friendly error without invoking Tauri
    const noPrev = await exportWithPreviousSettings(tEn);
    expect(noPrev.ok).toBe(false);
    expect(noPrev.message).toContain("No previous export");

    const invokeCalls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: async (cmd: string, args?: Record<string, unknown>) => {
        invokeCalls.push({ cmd, args });
        if (cmd === "pick_export_file_dialog") {
          return "D:\\exports\\fresh-copy.html";
        }
        return undefined;
      },
    };

    const editorState = useEditorStore.getState();
    useExportHistoryStore.getState().recordExport(editorState.filePath, editorState.activeTabId, {
      format: "html",
      targetPath: "D:\\exports\\original.html",
    });

    // 1. Overwrite previous -> MUST skip save dialog and write directly to D:\exports\original.html
    const overwriteRes = await exportAndOverwritePrevious(tEn);
    expect(overwriteRes.ok).toBe(true);
    expect(invokeCalls.some((c) => c.cmd === "pick_export_file_dialog")).toBe(false);
    const htmlCall = invokeCalls.find((c) => c.cmd === "export_html");
    expect(htmlCall?.args?.outputPath).toBe("D:\\exports\\original.html");

    // 2. Re-export with previous settings -> MUST prompt save dialog and write to newly picked path
    invokeCalls.length = 0;
    const againRes = await exportWithPreviousSettings(tEn);
    expect(againRes.ok).toBe(true);
    expect(invokeCalls.some((c) => c.cmd === "pick_export_file_dialog")).toBe(true);
    const againHtmlCall = invokeCalls.find((c) => c.cmd === "export_html");
    expect(againHtmlCall?.args?.outputPath).toBe("D:\\exports\\fresh-copy.html");
  });

  it("shows single-block PNG/SVG export actions in EditorContextMenu only for Mermaid and Math blocks", () => {
    const dummyEl = document.createElement("div");

    const { rerender } = render(
      <EditorContextMenu
        position={{ x: 100, y: 100, blockTarget: { kind: "mermaid", element: dummyEl } }}
        modKey="Ctrl"
        onClose={() => {}}
        onExecute={() => {}}
      />,
    );
    expect(screen.getByTestId("block-copy-png")).toBeTruthy();
    expect(screen.getByTestId("block-save-svg")).toBeTruthy();
    expect(screen.getByTestId("block-save-png")).toBeTruthy();

    rerender(
      <EditorContextMenu
        position={{ x: 100, y: 100, blockTarget: { kind: "mathBlock", element: dummyEl } }}
        modKey="Ctrl"
        onClose={() => {}}
        onExecute={() => {}}
      />,
    );
    expect(screen.getByTestId("block-copy-png")).toBeTruthy();
    expect(screen.getByTestId("block-save-svg")).toBeTruthy();
    expect(screen.getByTestId("block-save-png")).toBeTruthy();

    rerender(
      <EditorContextMenu
        position={{ x: 100, y: 100, blockTarget: { kind: "codeBlock", element: dummyEl } }}
        modKey="Ctrl"
        onClose={() => {}}
        onExecute={() => {}}
      />,
    );
    expect(screen.queryByTestId("block-copy-png")).toBeNull();
    expect(screen.queryByTestId("block-save-svg")).toBeNull();
    expect(screen.queryByTestId("block-save-png")).toBeNull();
  });

  it("renders Export PNG and dynamically enables Re-Export / Overwrite Previous items in File menu", async () => {
    render(
      <Titlebar
        onOpenFind={() => {}}
        onOpenReplace={() => {}}
        onOpenWorkspaceSearch={() => {}}
        onExecuteCommand={() => {}}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByRole("menuitem", { name: "File" }));
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(useRecentStore.getState().loaded).toBe(true);
    });

    expect(screen.getByRole("menuitem", { name: /Export Long Image \(PNG\)/ })).toBeTruthy();
    const prevBtn = screen.getByRole("menuitem", {
      name: /Export with Previous Settings/,
    }) as HTMLButtonElement;
    const overwriteBtn = screen.getByRole("menuitem", {
      name: /Export and Overwrite Previous/,
    }) as HTMLButtonElement;
    expect(prevBtn.disabled).toBe(true);
    expect(overwriteBtn.disabled).toBe(true);

    const { filePath, activeTabId } = useEditorStore.getState();
    act(() => {
      useExportHistoryStore.getState().recordExport(filePath, activeTabId, {
        format: "png",
        targetPath: "D:\\exports\\release-notes.png",
      });
    });

    const enabledPrev = screen.getByRole("menuitem", {
      name: /Export with Previous \(PNG\)/,
    }) as HTMLButtonElement;
    const enabledOverwrite = screen.getByRole("menuitem", {
      name: /Overwrite Previous \(release-notes\.png\)/,
    }) as HTMLButtonElement;
    expect(enabledPrev.disabled).toBe(false);
    expect(enabledOverwrite.disabled).toBe(false);
  });

  it("toggles pngForceLightPaper preference cleanly in ExportTab", async () => {
    await useSettingsStore.getState().setPngForceLightPaper(false);
    render(<ExportTab />);
    // Wait for initial mount detectPandoc() + finally setCheckingPandoc(false) to settle inside act
    await screen.findByText(/desktop application/i);
    await waitFor(() => {
      const detectBtn = screen.getByRole("button", { name: "Detect" }) as HTMLButtonElement;
      expect(detectBtn.disabled).toBe(false);
    });

    const toggle = screen.getByTestId("png-light-paper-toggle");
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    await act(async () => {
      fireEvent.click(toggle);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(useSettingsStore.getState().pngForceLightPaper).toBe(true);
      expect(toggle.getAttribute("aria-checked")).toBe("true");
    });
  });
});
