// @vitest-environment jsdom
import { editorViewCtx } from "@milkdown/kit/core";
import { sinkListItemCommand } from "@milkdown/kit/preset/commonmark";
import { undo } from "@milkdown/kit/prose/history";
import { TextSelection } from "@milkdown/kit/prose/state";
import { callCommand, getMarkdown } from "@milkdown/kit/utils";
import { describe, expect, it, vi } from "vitest";
import {
  CODE_BLOCK_FOCUS_EVENT,
  createBlockCopyButton,
  createBlockDeleteButton,
  deleteBlockNode,
  exitBlockNode,
  focusCodeBlockAtPos,
  setCopyButtonState,
} from "@/components/editor/milkdown/blockNodeUtils";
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

  it("keeps both round-tripped and live Tab-indented nested lists tight while preserving GFM task checkboxes", async () => {
    const tightNested = ["- Parent item", "  - Child item", "- Sibling item"].join("\n");
    const { markdown } = await roundtripMarkdown(tightNested);
    expect(markdown).not.toContain("- Parent item\n\n");
    expect(markdown).toContain("- Parent item\n  - Child item");

    // Live creation via ProseMirror schema defaults + sinkListItemCommand (Tab indent)
    const { editor, view, dispose } = await mountTestEditor("");
    try {
      const { bullet_list: bulletList, list_item: listItem, paragraph } = view.state.schema.nodes;
      const defaultItem = listItem.create(null, paragraph.create());
      expect(defaultItem.attrs.spread).toBe(false);
      expect(defaultItem.attrs.checked).toBeNull();

      const freshList = bulletList.create(null, [
        listItem.create(null, paragraph.create(null, view.state.schema.text("Parent item"))),
        listItem.create(null, paragraph.create(null, view.state.schema.text("Child item"))),
        listItem.create(null, paragraph.create(null, view.state.schema.text("Sibling item"))),
      ]);
      view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, freshList));

      let childTextPos = -1;
      view.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "Child item") {
          childTextPos = pos + 1;
        }
      });
      expect(childTextPos).toBeGreaterThan(0);
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, childTextPos)));

      // Tab indent second item into a nested child bullet list
      editor.action(callCommand(sinkListItemCommand.key));

      const serialized = editor.action(getMarkdown());
      expect(serialized).not.toContain("- Parent item\n\n");
      expect(serialized).toContain("- Parent item\n  - Child item\n- Sibling item");
    } finally {
      await dispose();
    }

    // GFM task checkboxes remain intact and tight
    const tasks = ["- [ ] Todo item", "- [x] Done item"].join("\n");
    const taskResult = await roundtripMarkdown(tasks);
    expect(taskResult.markdown.trim()).toBe(tasks);
  });

  it("handles exitBlockNode across document edges, frontmatter, and adjacent code blocks", async () => {
    const md = ["---", "title: Doc", "---", "", "```ts", "const a = 1;", "```"].join("\n");
    const { view, dispose } = await mountTestEditor(md);
    try {
      let codePos = -1;
      let codeSize = 0;
      view.state.doc.descendants((node, pos) => {
        if (node.type.name === "code_block" && codePos < 0) {
          codePos = pos;
          codeSize = node.nodeSize;
        }
      });
      expect(codePos).toBeGreaterThan(0);

      // Exiting "before" right after frontmatter inserts a paragraph between frontmatter and code block
      expect(exitBlockNode(view, codePos, codeSize, "before")).toBe(true);
      expect(view.state.doc.child(0).type.name).toBe("frontmatter");
      expect(view.state.doc.child(1).type.name).toBe("paragraph");
      expect(view.state.doc.child(2).type.name).toBe("code_block");

      // Re-find code block now that a paragraph sits above it
      let shiftedCodePos = -1;
      let shiftedCodeSize = 0;
      view.state.doc.descendants((node, pos) => {
        if (node.type.name === "code_block") {
          shiftedCodePos = pos;
          shiftedCodeSize = node.nodeSize;
        }
      });

      // Exiting "before" moves focus into the existing preceding paragraph without inserting another
      const countBefore = view.state.doc.childCount;
      expect(exitBlockNode(view, shiftedCodePos, shiftedCodeSize, "before")).toBe(true);
      expect(view.state.doc.childCount).toBe(countBefore);
      expect(view.state.selection.$from.parent.type.name).toBe("paragraph");

      // Exiting "after" at document tail appends a fresh paragraph below
      expect(exitBlockNode(view, shiftedCodePos, shiftedCodeSize, "after")).toBe(true);
      expect(view.state.doc.lastChild?.type.name).toBe("paragraph");

      // Exiting "after" when a trailing paragraph already exists reuses it
      const countWithTail = view.state.doc.childCount;
      expect(exitBlockNode(view, shiftedCodePos, shiftedCodeSize, "after")).toBe(true);
      expect(view.state.doc.childCount).toBe(countWithTail);

      // Out-of-bounds guards return false safely
      expect(exitBlockNode(view, -1, 2, "after")).toBe(false);
      expect(exitBlockNode(view, view.state.doc.content.size + 5, 2, "before")).toBe(false);
    } finally {
      await dispose();
    }

    // Two adjacent code blocks: exitBlockNode dispatches CODE_BLOCK_FOCUS_EVENT between them,
    // and exiting before the very first block inserts a paragraph at doc start.
    const twoBlocks = ["```js", "one", "```", "", "```js", "two", "```"].join("\n");
    const { view: view2, dispose: dispose2 } = await mountTestEditor(twoBlocks);
    try {
      const blocks: Array<{ pos: number; size: number }> = [];
      view2.state.doc.descendants((node, pos) => {
        if (node.type.name === "code_block") {
          blocks.push({ pos, size: node.nodeSize });
        }
      });
      expect(blocks).toHaveLength(2);

      const secondDom = view2.nodeDOM(blocks[1].pos);
      const firstDom = view2.nodeDOM(blocks[0].pos);
      expect(secondDom).toBeInstanceOf(HTMLElement);
      expect(firstDom).toBeInstanceOf(HTMLElement);

      const receivedEdges: string[] = [];
      (secondDom as HTMLElement).addEventListener(CODE_BLOCK_FOCUS_EVENT, (ev) => {
        receivedEdges.push((ev as CustomEvent<{ edge: string }>).detail.edge);
      });
      (firstDom as HTMLElement).addEventListener(CODE_BLOCK_FOCUS_EVENT, (ev) => {
        receivedEdges.push((ev as CustomEvent<{ edge: string }>).detail.edge);
      });

      expect(exitBlockNode(view2, blocks[0].pos, blocks[0].size, "after")).toBe(true);
      expect(exitBlockNode(view2, blocks[1].pos, blocks[1].size, "before")).toBe(true);
      expect(receivedEdges).toEqual(["start", "end"]);

      // Exiting "before" at pos 0 inserts a paragraph above the first code block
      expect(exitBlockNode(view2, blocks[0].pos, blocks[0].size, "before")).toBe(true);
      expect(view2.state.doc.firstChild?.type.name).toBe("paragraph");
    } finally {
      await dispose2();
    }
  });

  it("deletes a sole block node safely with single-step undo and wires copy/delete buttons", async () => {
    const { view, dispose } = await mountTestEditor("```ts\nconst x = 1;\n```");
    try {
      expect(view.state.doc.firstChild?.type.name).toBe("code_block");
      const size = view.state.doc.firstChild?.nodeSize ?? 0;

      // Invalid bounds return false
      expect(deleteBlockNode(view, -1, size)).toBe(false);
      expect(deleteBlockNode(view, view.state.doc.content.size, size)).toBe(false);

      // Deleting the sole block leaves an empty paragraph and restores via undo
      expect(deleteBlockNode(view, 0, size)).toBe(true);
      expect(view.state.doc.firstChild?.type.name).toBe("paragraph");
      expect(undo(view.state, view.dispatch)).toBe(true);
      expect(view.state.doc.firstChild?.type.name).toBe("code_block");

      // focusCodeBlockAtPos returns false when nodeDOM isn't an HTMLElement
      expect(focusCodeBlockAtPos(view, 9999, "start")).toBe(false);
    } finally {
      await dispose();
    }

    // Helper button factories & copied state toggle
    const onCopy = vi.fn();
    const copyBtn = createBlockCopyButton("Copy", onCopy);
    expect(copyBtn.dataset.copied).toBe("false");
    expect(copyBtn.getAttribute("aria-label")).toBe("Copy");
    copyBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    copyBtn.click();
    expect(onCopy).toHaveBeenCalledTimes(1);

    setCopyButtonState(copyBtn, true, "Copy", "Copied");
    expect(copyBtn.dataset.copied).toBe("true");
    expect(copyBtn.getAttribute("aria-label")).toBe("Copied");

    const onDelete = vi.fn();
    const deleteBtn = createBlockDeleteButton("Delete", onDelete);
    expect(deleteBtn.getAttribute("aria-label")).toBe("Delete");
    deleteBtn.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    deleteBtn.click();
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
