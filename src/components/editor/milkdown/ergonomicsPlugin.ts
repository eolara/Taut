import { prosePluginsCtx, SchemaReady } from "@milkdown/kit/core";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import { undoInputRule } from "@milkdown/kit/prose/inputrules";
import { keymap } from "@milkdown/kit/prose/keymap";
import { Fragment } from "@milkdown/kit/prose/model";
import {
  type Command,
  type EditorState,
  TextSelection,
  type Transaction,
} from "@milkdown/kit/prose/state";
import {
  addRowAfter,
  findTable,
  goToNextCell,
  isInTable,
  TableMap,
} from "@milkdown/kit/prose/tables";
import type { EditorView } from "@milkdown/kit/prose/view";
import { focusCodeBlockAtPos } from "./blockNodeUtils";
import {
  deleteTableRowSafely,
  handleTableArrowDown,
  handleTableArrowUp,
  insertTableRowBelowAndFocus,
  moveTableColumn,
  moveTableRow,
} from "./tableUtils";

/**
 * Moves the active list item (within its parent list) or top-level document block
 * up (`-1`) or down (`1`) by one sibling position in a single undoable transaction,
 * preserving the user's selection offset inside the moved block.
 * Never displaces leading YAML frontmatter from position 0.
 */
export function moveActiveBlockCommand(direction: -1 | 1): Command {
  return (state: EditorState, dispatch?: (tr: Transaction) => void): boolean => {
    const { selection, doc } = state;
    const { $from } = selection;
    if ($from.depth < 1) return false;

    // Prefer moving the nearest list_item among its sibling list items if in bounds.
    let parentDepth = 0;
    for (let d = $from.depth; d >= 1; d -= 1) {
      const node = $from.node(d);
      const container = $from.node(d - 1);
      if (
        node.type.name === "list_item" &&
        (container.type.name === "bullet_list" || container.type.name === "ordered_list")
      ) {
        const idx = $from.index(d - 1);
        const targetIdx = idx + direction;
        if (targetIdx >= 0 && targetIdx < container.childCount) {
          parentDepth = d - 1;
          break;
        }
      }
    }

    const parentNode = parentDepth === 0 ? doc : $from.node(parentDepth);
    const parentStart = parentDepth === 0 ? 0 : $from.start(parentDepth);
    const currentIndex = $from.index(parentDepth);
    const targetIndex = currentIndex + direction;

    if (targetIndex < 0 || targetIndex >= parentNode.childCount) {
      return false;
    }

    const currentNode = parentNode.child(currentIndex);
    const siblingNode = parentNode.child(targetIndex);

    // Protect YAML Frontmatter at document index 0 from ever being swapped out of top position.
    if (
      parentDepth === 0 &&
      (currentNode.type.name === "frontmatter" || siblingNode.type.name === "frontmatter")
    ) {
      return false;
    }

    // Compute exact child boundaries within `parentNode`.
    let offset = parentStart;
    let currentStart = 0;
    let siblingStart = 0;
    for (let i = 0; i < parentNode.childCount; i += 1) {
      const size = parentNode.child(i).nodeSize;
      if (i === currentIndex) currentStart = offset;
      if (i === targetIndex) siblingStart = offset;
      offset += size;
    }

    const currentEnd = currentStart + currentNode.nodeSize;
    const siblingEnd = siblingStart + siblingNode.nodeSize;

    const relAnchor = Math.max(0, Math.min(selection.anchor - currentStart, currentNode.nodeSize));
    const relHead = Math.max(0, Math.min(selection.head - currentStart, currentNode.nodeSize));

    const tr = state.tr;
    let nextCurrentStart: number;

    if (direction === -1) {
      tr.replaceWith(siblingStart, currentEnd, Fragment.from([currentNode, siblingNode]));
      nextCurrentStart = siblingStart;
    } else {
      tr.replaceWith(currentStart, siblingEnd, Fragment.from([siblingNode, currentNode]));
      nextCurrentStart = currentStart + siblingNode.nodeSize;
    }

    const nextAnchor = Math.max(0, Math.min(nextCurrentStart + relAnchor, tr.doc.content.size));
    const nextHead = Math.max(0, Math.min(nextCurrentStart + relHead, tr.doc.content.size));
    try {
      tr.setSelection(TextSelection.create(tr.doc, nextAnchor, nextHead));
    } catch {
      tr.setSelection(TextSelection.near(tr.doc.resolve(nextAnchor)));
    }

    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

export function moveActiveBlockInView(view: EditorView, direction: -1 | 1): boolean {
  return moveActiveBlockCommand(direction)(view.state, view.dispatch);
}

/**
 * Enhanced table Tab navigation:
 * - `Tab` advances to the next cell; when already in the very last cell of a table,
 *   appends a new row AND focuses its first cell in ONE undoable transaction.
 * - `Shift+Tab` moves smoothly to the previous cell.
 */
export const handleTableTabNext: Command = (state, dispatch) => {
  if (!isInTable(state)) return false;

  if (goToNextCell(1)(state, dispatch)) {
    return true;
  }

  // Already in the last cell: append a row after and move selection into its first cell.
  let capturedTr: Transaction | null = null;
  const added = addRowAfter(state, (tr) => {
    capturedTr = tr;
  });
  if (!added || !capturedTr) return false;

  const tr: Transaction = capturedTr;
  const nextState = state.apply(tr);
  const table = findTable(nextState.selection.$from);
  if (table) {
    const map = TableMap.get(table.node);
    const firstCellOffset = map.map[(map.height - 1) * map.width];
    if (typeof firstCellOffset === "number") {
      const targetPos = table.start + firstCellOffset + 1;
      tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
    }
  }

  dispatch?.(tr.scrollIntoView());
  return true;
};

export const handleTableTabPrev: Command = (state, dispatch) => {
  if (!isInTable(state)) return false;
  return goToNextCell(-1)(state, dispatch);
};

/**
 * Synchronously updates ProseMirror selection to offset 0 when pressing `Home` on the first visual
 * line of a textblock so debounced plugins (like Milkdown's heading-id sync) can never snap the
 * caret back to the end of the line before a subsequent `Backspace`.
 */
export const handleHomeOnFirstVisualLine: Command = (state, dispatch, view) => {
  if (!view || !state.selection.empty) return false;
  const { $from } = state.selection;
  if (!$from.parent.isTextblock || $from.parentOffset === 0) return false;
  if (!view.endOfTextblock("up")) return false;
  const startPos = $from.start();
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, startPos)).scrollIntoView());
  return true;
};

/**
 * Converts a heading smoothly back to a normal paragraph when pressing `Backspace`
 * with a collapsed caret at offset 0 of the heading.
 */
export const handleHeadingStartBackspace: Command = (state, dispatch) => {
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  if ($from.parent.type.name !== "heading" || $from.parentOffset !== 0) {
    return false;
  }
  const paragraphType = state.schema.nodes.paragraph;
  if (!paragraphType) return false;
  const headingPos = $from.before($from.depth);
  const tr = state.tr.setNodeMarkup(headingPos, paragraphType, null);
  dispatch?.(tr.scrollIntoView());
  return true;
};

function handleArrowIntoAdjacentCodeBlock(direction: "down" | "up"): Command {
  return (state, _dispatch, view) => {
    if (!view || !state.selection.empty || isInTable(state)) return false;
    const { $from } = state.selection;
    if (!$from.parent.isTextblock || $from.depth < 1) return false;

    const atEdge = direction === "down" ? view.endOfTextblock("down") : view.endOfTextblock("up");
    if (!atEdge) return false;

    const parentDepth = $from.depth - 1;
    const parentNode = $from.node(parentDepth);
    const currentIndex = $from.index(parentDepth);
    const targetIndex = direction === "down" ? currentIndex + 1 : currentIndex - 1;
    if (targetIndex < 0 || targetIndex >= parentNode.childCount) return false;

    const targetNode = parentNode.child(targetIndex);
    if (targetNode.type.name !== "code_block") return false;

    const targetPos =
      direction === "down"
        ? $from.after($from.depth)
        : $from.before($from.depth) - targetNode.nodeSize;
    return focusCodeBlockAtPos(view, targetPos, direction === "down" ? "start" : "end");
  };
}

const handleArrowDownErgonomics: Command = (state, dispatch, view) => {
  if (handleTableArrowDown(state, dispatch, view)) return true;
  return handleArrowIntoAdjacentCodeBlock("down")(state, dispatch, view);
};

const handleArrowUpErgonomics: Command = (state, dispatch, view) => {
  if (handleTableArrowUp(state, dispatch, view)) return true;
  return handleArrowIntoAdjacentCodeBlock("up")(state, dispatch, view);
};

/**
 * Undoes the most recently triggered InputRule in one step.
 * For Enter-triggered block rules (`text === "\n"`, e.g. ```` ```js ```` + Enter or `---` + Enter),
 * inverts the transformation back to the pre-Enter paragraph without inserting a literal newline.
 */
export const undoLastInputRule: Command = (state, dispatch) => {
  for (const plugin of state.plugins) {
    if (!plugin.spec.isInputRules) continue;
    const undoable = plugin.getState(state) as
      | {
          transform: Transaction;
          from: number;
          to: number;
          text: string;
        }
      | null
      | undefined;
    if (!undoable) continue;

    if (undoable.text === "\n") {
      if (dispatch) {
        const tr = state.tr;
        const toUndo = undoable.transform;
        for (let j = toUndo.steps.length - 1; j >= 0; j -= 1) {
          const step = toUndo.steps[j];
          const doc = toUndo.docs[j];
          if (step && doc) {
            tr.step(step.invert(doc));
          }
        }
        const safePos = Math.max(0, Math.min(undoable.from, tr.doc.content.size));
        tr.setSelection(TextSelection.near(tr.doc.resolve(safePos)));
        dispatch(tr.scrollIntoView());
      }
      return true;
    }

    return undoInputRule(state, dispatch);
  }
  return false;
};

export const editorErgonomicsPlugin: MilkdownPlugin = (ctx) => async () => {
  await ctx.wait(SchemaReady);
  // Allow preset keymaps to register, then prepend high-priority ergonomics handlers.
  await Promise.resolve();

  const ergKeymap = keymap({
    "Mod-z": undoLastInputRule,
    Home: handleHomeOnFirstVisualLine,
    Backspace: handleHeadingStartBackspace,
    ArrowDown: handleArrowDownErgonomics,
    ArrowUp: handleArrowUpErgonomics,
    Tab: handleTableTabNext,
    "Shift-Tab": handleTableTabPrev,
    "Mod-Enter": insertTableRowBelowAndFocus,
    "Shift-Mod-Backspace": deleteTableRowSafely,
    "Alt-Shift-ArrowUp": moveTableRow(-1),
    "Alt-Shift-ArrowDown": moveTableRow(1),
    "Alt-Shift-ArrowLeft": moveTableColumn(-1),
    "Alt-Shift-ArrowRight": moveTableColumn(1),
    "Alt-ArrowUp": moveActiveBlockCommand(-1),
    "Alt-ArrowDown": moveActiveBlockCommand(1),
  });

  ctx.update(prosePluginsCtx, (prev) => [ergKeymap, ...prev]);
};
