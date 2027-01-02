// @vitest-environment jsdom
import { editorViewCtx } from "@milkdown/kit/core";
import { TextSelection } from "@milkdown/kit/prose/state";
import { getMarkdown } from "@milkdown/kit/utils";
import { describe, expect, it } from "vitest";
import {
  createMilkdownEditor,
  roundtripMarkdown,
} from "@/components/editor/milkdown/createMilkdownEditor";
import { handleHeadingStartBackspace } from "@/components/editor/milkdown/ergonomicsPlugin";
import { handleTableArrowDown, handleTableArrowUp } from "@/components/editor/milkdown/tableUtils";

async function mountTestEditor(markdown: string) {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const editor = await createMilkdownEditor({
    root,
    defaultValue: markdown,
    getAssetToken: () => null,
    getPlatform: () => "web",
  });
  const view = editor.ctx.get(editorViewCtx);
  return {
    editor,
    view,
    async dispose() {
      await editor.destroy();
      root.remove();
    },
  };
}

describe("v0.2.2 writing-flow keyboard ergonomics", () => {
  it("converts a heading back to a paragraph on Backspace at offset 0, and ignores mid-heading offsets", async () => {
    const { editor, view, dispose } = await mountTestEditor("# Hello Heading");
    try {
      // Caret at offset 3 inside heading -> must NOT convert block type
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 4)));
      expect(handleHeadingStartBackspace(view.state, view.dispatch)).toBe(false);
      expect(view.state.doc.firstChild?.type.name).toBe("heading");

      // Caret at offset 0 inside heading -> converts cleanly to paragraph keeping text
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
      expect(handleHeadingStartBackspace(view.state, view.dispatch)).toBe(true);
      expect(view.state.doc.firstChild?.type.name).toBe("paragraph");
      expect(view.state.doc.firstChild?.textContent).toBe("Hello Heading");
      expect(editor.action(getMarkdown()).trim()).toBe("Hello Heading");
    } finally {
      await dispose();
    }
  });

  it("escapes out of a document-edge table on ArrowDown (last row) and ArrowUp (first row)", async () => {
    const md = ["| A | B |", "| --- | --- |", "| 1 | 2 |"].join("\n");
    const { view, dispose } = await mountTestEditor(md);
    try {
      // Find last cell text ("2") and place caret at its end
      let lastCellEndPos = -1;
      let firstCellStartPos = -1;
      view.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "A" && firstCellStartPos < 0) {
          firstCellStartPos = pos;
        }
        if (node.isText && node.text === "2") {
          lastCellEndPos = pos + node.nodeSize;
        }
      });
      expect(lastCellEndPos).toBeGreaterThan(0);
      expect(firstCellStartPos).toBeGreaterThan(0);

      // ArrowDown at last row appends a new paragraph after the table
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, lastCellEndPos)),
      );
      expect(handleTableArrowDown(view.state, view.dispatch)).toBe(true);
      expect(view.state.doc.lastChild?.type.name).toBe("paragraph");
      expect(view.state.selection.$from.parent.type.name).toBe("paragraph");

      // ArrowUp at header row prepends a new paragraph before the table
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, firstCellStartPos)),
      );
      expect(handleTableArrowUp(view.state, view.dispatch)).toBe(true);
      expect(view.state.doc.firstChild?.type.name).toBe("paragraph");
      expect(view.state.selection.$from.parent.type.name).toBe("paragraph");
    } finally {
      await dispose();
    }
  });

  it("keeps nested bullet lists tight without inserting spurious blank lines", async () => {
    const tightNested = ["- Parent item", "  - Child item", "- Sibling item"].join("\n");
    const { markdown } = await roundtripMarkdown(tightNested);
    expect(markdown).not.toContain("- Parent item\n\n");
    expect(markdown).toContain("- Parent item\n  - Child item");
  });
});
