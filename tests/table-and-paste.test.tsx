// @vitest-environment jsdom
import { editorViewCtx } from "@milkdown/kit/core";
import { undo } from "@milkdown/kit/prose/history";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { getMarkdown } from "@milkdown/kit/utils";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { InsertDialog } from "@/components/editor/InsertDialog";
import { createMilkdownEditor } from "@/components/editor/milkdown/createMilkdownEditor";
import { executeWysiwygCommand } from "@/components/editor/milkdown/executeWysiwygCommand";
import {
  cleanPastedHtml,
  parseHtmlTableGrid,
  parseTsvGrid,
  shouldParsePastedPlainMarkdown,
} from "@/components/editor/milkdown/smartPastePlugin";
import {
  buildProseMirrorTableFromGrid,
  deleteTableRowSafely,
  insertTableRowBelowAndFocus,
  moveTableRow,
} from "@/components/editor/milkdown/tableUtils";
import { useSettingsStore } from "@/stores/settingsStore";

beforeAll(() => {
  const emptyRect = () => ({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    toJSON: () => ({}),
  });
  const emptyRectList = () => Object.assign([emptyRect()], { item: () => emptyRect() });
  if (!Range.prototype.getClientRects) {
    Range.prototype.getClientRects = emptyRectList as unknown as Range["getClientRects"];
  }
  if (!Range.prototype.getBoundingClientRect) {
    Range.prototype.getBoundingClientRect = emptyRect as unknown as Range["getBoundingClientRect"];
  }
  if (!Element.prototype.getClientRects) {
    Element.prototype.getClientRects = emptyRectList as unknown as Element["getClientRects"];
  }
});

afterEach(() => {
  cleanup();
});

function placeCaretOnText(view: EditorView, needle: string) {
  let targetPos = 1;
  view.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === needle) {
      targetPos = pos;
      return false;
    }
    return true;
  });
  view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(targetPos))));
}

describe("Module 1: Power table editing & smart clipboard paste", () => {
  it("parses Excel/Sheets TSV grids with quoted multi-line cells while rejecting ordinary prose", () => {
    const excelTsv =
      'Name\tRole\tNote\nAlice\tEngineer\t"Line 1\nLine 2"\nBob\t"PM ""Lead"""\tOK\n';
    expect(parseTsvGrid(excelTsv)).toEqual([
      ["Name", "Role", "Note"],
      ["Alice", "Engineer", "Line 1 Line 2"],
      ["Bob", 'PM "Lead"', "OK"],
    ]);

    // Ragged row pads cleanly to maxCols
    expect(parseTsvGrid("A\tB\tC\n1\t2\n")).toEqual([
      ["A", "B", "C"],
      ["1", "2", ""],
    ]);

    // Ordinary prose with a single tab or fenced code is rejected
    expect(parseTsvGrid("Just a sentence\twith one tab.")).toBeNull();
    expect(parseTsvGrid("```ts\na\tb\nc\td\n```")).toBeNull();
  });

  it("extracts standalone HTML tables with colspan and strips noisy clipboard HTML attributes", () => {
    const html = `
      <!--StartFragment-->
      <style>td { color: red; }</style>
      <table style="border:1px solid #000" class="xl65">
        <tr><th colspan="2">Summary</th><th>Score</th></tr>
        <tr><td style="font-family:Arial">Rust</td><td>Fast</td><td>99</td></tr>
      </table>
      <img width="1" height="1" src="https://tracker.example/p.gif" />
      <!--EndFragment-->
    `;
    expect(parseHtmlTableGrid(html)).toEqual([
      ["Summary", "", "Score"],
      ["Rust", "Fast", "99"],
    ]);

    const cleaned = cleanPastedHtml(
      `<p style="font-size:14pt" class="MsoNormal"><o:p></o:p>Hello<img width="1" height="1" src="x.gif" />\u200B</p>`,
    );
    expect(cleaned).toBe("<p>Hello</p>");

    // Mixed article HTML with prose outside the table is NOT hijacked as a bare table
    const articleHtml = `<p>This is a full article paragraph with lots of surrounding commentary.</p><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>`;
    expect(parseHtmlTableGrid(articleHtml)).toBeNull();

    // Rowspan preserves column alignment across subsequent rows
    const rowspanHtml = `
      <table>
        <tr><th>Group</th><th>Item</th></tr>
        <tr><td rowspan="2">Fruit</td><td>Apple</td></tr>
        <tr><td>Banana</td></tr>
      </table>
    `;
    expect(parseHtmlTableGrid(rowspanHtml)).toEqual([
      ["Group", "Item"],
      ["Fruit", "Apple"],
      ["", "Banana"],
    ]);
  });

  it("detects plain-text Markdown blocks for smart paste without misfiring on plain sentences", () => {
    expect(shouldParsePastedPlainMarkdown("```rust\nfn main() {}\n```")).toBe(true);
    expect(shouldParsePastedPlainMarkdown("| A | B |\n| --- | --- |\n| 1 | 2 |")).toBe(true);
    expect(shouldParsePastedPlainMarkdown("# Heading\n\nBody paragraph")).toBe(true);
    expect(shouldParsePastedPlainMarkdown("- Item one\n- Item two")).toBe(true);
    expect(shouldParsePastedPlainMarkdown("> [!TIP]\n> Remember to save.")).toBe(true);

    expect(shouldParsePastedPlainMarkdown("Just a regular line of text.")).toBe(false);
    expect(shouldParsePastedPlainMarkdown("Single sentence without markdown")).toBe(false);
  });

  it("splits multi-line Ctrl+Shift+V plain paste into separate paragraphs without parsing Markdown", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);

    const editor = await createMilkdownEditor({
      root,
      defaultValue: "Start",
      getAssetToken: () => null,
      getPlatform: () => "web",
    });

    try {
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const endPos = view.state.doc.content.size - 1;
        view.dispatch(
          view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(endPos))),
        );

        view.dom.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "V",
            ctrlKey: true,
            shiftKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );

        const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as Event & {
          clipboardData: {
            files: File[];
            getData: (type: string) => string;
          };
        };
        pasteEvent.clipboardData = {
          files: [],
          getData: (type: string) =>
            type === "text/plain" ? " Line One\nLine Two\n**literal**" : "",
        };
        view.dom.dispatchEvent(pasteEvent);

        const paras = Array.from(root.querySelectorAll(".ProseMirror p")).map((p) => p.textContent);
        expect(paras).toEqual(["Start Line One", "Line Two", "**literal**"]);
        expect(root.querySelectorAll(".ProseMirror strong").length).toBe(0);
      });
    } finally {
      await editor.destroy();
      root.remove();
    }
  });

  it("supports Mod+Enter row insert, Shift+Mod+Backspace row delete, body row reorder, and column reorder with single-step undo", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);

    const md = ["| ColA | ColB |", "| :--- | ---: |", "| R1A | R1B |", "| R2A | R2B |", ""].join(
      "\n",
    );

    const editor = await createMilkdownEditor({
      root,
      defaultValue: md,
      getAssetToken: () => null,
      getPlatform: () => "web",
    });

    try {
      // 1. Move body row 2 ("R2A") up -> swaps with row 1 while keeping header row pinned
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        placeCaretOnText(view, "R2A");
        expect(moveTableRow(-1)(view.state, view.dispatch)).toBe(true);
      });
      const afterRowUp = editor.action(getMarkdown());
      expect(afterRowUp.indexOf("R2A")).toBeLessThan(afterRowUp.indexOf("R1A"));

      // Attempting to move row 1 into header row 0 is safely blocked
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        placeCaretOnText(view, "R2A");
        expect(moveTableRow(-1)(view.state, view.dispatch)).toBe(false);
      });

      // 2. Move column 0 ("ColA") right -> swaps header, cells, and alignments in one transaction
      await executeWysiwygCommand(editor, "table.moveColRight");
      const afterColSwap = editor.action(getMarkdown());
      expect(afterColSwap.indexOf("ColB")).toBeLessThan(afterColSwap.indexOf("ColA"));
      expect(afterColSwap.indexOf("R2B")).toBeLessThan(afterColSwap.indexOf("R2A"));

      // Single Ctrl+Z reverts the column move cleanly
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        undo(view.state, view.dispatch);
      });
      const afterUndo = editor.action(getMarkdown());
      expect(afterUndo.indexOf("ColA")).toBeLessThan(afterUndo.indexOf("ColB"));

      // 3. Mod+Enter inserts a row below and focuses its first cell; Shift+Mod+Backspace deletes that row
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        placeCaretOnText(view, "R2A");
        expect(insertTableRowBelowAndFocus(view.state, view.dispatch)).toBe(true);
      });
      expect(root.querySelectorAll("table tr").length).toBe(4);

      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        expect(deleteTableRowSafely(view.state, view.dispatch)).toBe(true);
      });
      expect(root.querySelectorAll("table tr").length).toBe(3);

      // 4. buildProseMirrorTableFromGrid creates a valid table node matching Milkdown GFM schema
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const node = buildProseMirrorTableFromGrid(view.state.schema, [
          ["H1", "H2"],
          ["V1", "V2"],
        ]);
        expect(node).not.toBeNull();
        expect(node?.type.name).toBe("table");
        expect(node?.childCount).toBe(2);
      });
    } finally {
      await editor.destroy();
      root.remove();
    }
  });

  it("InsertDialog renders interactive visual table grid picker and confirms hovered dimensions on click", () => {
    useSettingsStore.setState({ localeSetting: "en", locale: "en" });
    const onCancel = vi.fn();
    const onConfirm = vi.fn();

    render(<InsertDialog kind="table" onCancel={onCancel} onConfirm={onConfirm} />);

    const grid = screen.getByTestId("table-size-grid");
    expect(grid).toBeTruthy();
    const cell4x5 = grid.querySelector('[data-grid-cell="4x5"]') as HTMLButtonElement;
    expect(cell4x5).toBeTruthy();

    fireEvent.mouseEnter(cell4x5);
    expect(screen.getByText("4 × 5")).toBeTruthy();

    fireEvent.click(cell4x5);
    expect(onConfirm).toHaveBeenCalledWith("table", { rows: 4, cols: 5 });
  });
});
