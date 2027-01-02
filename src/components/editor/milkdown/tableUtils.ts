import {
  DOMParser as ProseMirrorDOMParser,
  Fragment,
  type Node as ProseMirrorNode,
  type Schema,
} from "@milkdown/kit/prose/model";
import {
  type Command,
  type EditorState,
  TextSelection,
  type Transaction,
} from "@milkdown/kit/prose/state";
import {
  addRowAfter,
  deleteRow,
  findTable,
  isInTable,
  selectionCell,
  TableMap,
} from "@milkdown/kit/prose/tables";
import { exitBlockNode } from "./blockNodeUtils";

interface ActiveTableCellContext {
  tableNode: ProseMirrorNode;
  tablePos: number;
  tableStart: number;
  row: number;
  col: number;
  rowCount: number;
  colCount: number;
}

function resolveActiveTableCell(state: EditorState): ActiveTableCellContext | null {
  if (!isInTable(state)) return null;
  const table = findTable(state.selection.$from);
  if (!table) return null;

  let $cell;
  try {
    $cell = selectionCell(state);
  } catch {
    return null;
  }

  const map = TableMap.get(table.node);
  const rect = map.findCell($cell.pos - table.start);
  return {
    tableNode: table.node,
    tablePos: table.pos,
    tableStart: table.start,
    row: rect.top,
    col: rect.left,
    rowCount: map.height,
    colCount: map.width,
  };
}

function selectCellInTable(tr: Transaction, tablePos: number, row: number, col: number): void {
  const tableNode = tr.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== "table") return;
  const map = TableMap.get(tableNode);
  const safeRow = Math.max(0, Math.min(row, map.height - 1));
  const safeCol = Math.max(0, Math.min(col, map.width - 1));
  const cellOffset = map.map[safeRow * map.width + safeCol];
  if (typeof cellOffset !== "number") return;
  const targetPos = tablePos + 1 + cellOffset + 1;
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(targetPos, tr.doc.content.size))));
}

/**
 * Typora-style `Mod+Enter` inside a table:
 * inserts a new row directly below the active row and focuses its first cell
 * in a single undoable transaction.
 */
export const insertTableRowBelowAndFocus: Command = (state, dispatch) => {
  const ctx = resolveActiveTableCell(state);
  if (!ctx) return false;

  let capturedTr: Transaction | null = null;
  const added = addRowAfter(state, (tr) => {
    capturedTr = tr;
  });
  if (!added || !capturedTr) return false;

  const tr: Transaction = capturedTr;
  selectCellInTable(tr, ctx.tablePos, ctx.row + 1, 0);
  dispatch?.(tr.scrollIntoView());
  return true;
};

/**
 * Typora-style `Shift+Mod+Backspace` inside a table:
 * deletes the active body row cleanly while refusing to destroy the table header row
 * if it is the only row remaining.
 */
export const deleteTableRowSafely: Command = (state, dispatch) => {
  const ctx = resolveActiveTableCell(state);
  if (!ctx) return false;
  if (ctx.rowCount <= 1) return false;
  // Preserve the GFM header row when deleting via row shortcut.
  if (ctx.row === 0) return false;
  return deleteRow(state, dispatch);
};

/**
 * Swaps the active body row with the adjacent body row above (`-1`) or below (`1`)
 * in a single undoable transaction while keeping the header row pinned at index 0.
 */
export function moveTableRow(direction: -1 | 1): Command {
  return (state, dispatch) => {
    const ctx = resolveActiveTableCell(state);
    if (!ctx) return false;

    // Row 0 is the GFM `table_header_row`; only body rows (`1..rowCount-1`) can reorder.
    const targetRow = ctx.row + direction;
    if (ctx.row < 1 || targetRow < 1 || targetRow >= ctx.tableNode.childCount) {
      return false;
    }

    const rows: ProseMirrorNode[] = [];
    for (let i = 0; i < ctx.tableNode.childCount; i += 1) {
      rows.push(ctx.tableNode.child(i));
    }
    const temp = rows[ctx.row];
    rows[ctx.row] = rows[targetRow];
    rows[targetRow] = temp;

    const nextTable = ctx.tableNode.type.create(ctx.tableNode.attrs, Fragment.fromArray(rows));
    const tr = state.tr.replaceWith(ctx.tablePos, ctx.tablePos + ctx.tableNode.nodeSize, nextTable);
    selectCellInTable(tr, ctx.tablePos, targetRow, ctx.col);
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/**
 * Swaps the active column with the adjacent column to the left (`-1`) or right (`1`)
 * across both the header row and all body rows in one undoable transaction,
 * preserving cell alignment attributes and inline formatting.
 */
export function moveTableColumn(direction: -1 | 1): Command {
  return (state, dispatch) => {
    const ctx = resolveActiveTableCell(state);
    if (!ctx) return false;

    const targetCol = ctx.col + direction;
    if (targetCol < 0 || targetCol >= ctx.colCount) {
      return false;
    }

    const nextRows: ProseMirrorNode[] = [];
    for (let r = 0; r < ctx.tableNode.childCount; r += 1) {
      const rowNode = ctx.tableNode.child(r);
      if (rowNode.childCount !== ctx.colCount) {
        // Bail cleanly if table has merged/ragged cells.
        return false;
      }
      const cells: ProseMirrorNode[] = [];
      for (let c = 0; c < rowNode.childCount; c += 1) {
        cells.push(rowNode.child(c));
      }
      const temp = cells[ctx.col];
      cells[ctx.col] = cells[targetCol];
      cells[targetCol] = temp;
      nextRows.push(rowNode.type.create(rowNode.attrs, Fragment.fromArray(cells)));
    }

    const nextTable = ctx.tableNode.type.create(ctx.tableNode.attrs, Fragment.fromArray(nextRows));
    const tr = state.tr.replaceWith(ctx.tablePos, ctx.tablePos + ctx.tableNode.nodeSize, nextTable);
    selectCellInTable(tr, ctx.tablePos, ctx.row, targetCol);
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

/**
 * Escapes cleanly out of a table when pressing `ArrowDown` on the final visual line
 * of a cell in the last row, inserting a fresh paragraph below if the table is at document end.
 */
export const handleTableArrowDown: Command = (state, dispatch, view) => {
  if (!state.selection.empty) return false;
  const ctx = resolveActiveTableCell(state);
  if (!ctx || ctx.row !== ctx.rowCount - 1) return false;

  const { $from } = state.selection;
  // Let multi-line cells navigate down through inner lines first.
  const atVisualBottom = view
    ? view.endOfTextblock("down")
    : $from.parentOffset === $from.parent.content.size;
  if (!atVisualBottom) return false;

  // Ensure caret is in the last child block of the cell.
  let cellDepth = -1;
  for (let d = $from.depth; d >= 1; d -= 1) {
    const name = $from.node(d).type.name;
    if (name === "table_cell" || name === "table_header") {
      cellDepth = d;
      break;
    }
  }
  if (cellDepth > 0 && $from.index(cellDepth) < $from.node(cellDepth).childCount - 1) {
    return false;
  }

  if (view) {
    return exitBlockNode(view, ctx.tablePos, ctx.tableNode.nodeSize, "after");
  }

  const afterPos = ctx.tablePos + ctx.tableNode.nodeSize;
  const $after = state.doc.resolve(afterPos);
  if ($after.nodeAfter) {
    const tr = state.tr.setSelection(TextSelection.near($after, 1));
    dispatch?.(tr.scrollIntoView());
    return true;
  }
  const paragraphType = state.schema.nodes.paragraph;
  if (!paragraphType) return false;
  const tr = state.tr.insert(afterPos, paragraphType.create());
  tr.setSelection(TextSelection.create(tr.doc, Math.min(afterPos + 1, tr.doc.content.size)));
  dispatch?.(tr.scrollIntoView());
  return true;
};

/**
 * Escapes cleanly out of a table when pressing `ArrowUp` on the first visual line
 * of a header cell, inserting a fresh paragraph above if the table starts at document pos 0.
 */
export const handleTableArrowUp: Command = (state, dispatch, view) => {
  if (!state.selection.empty) return false;
  const ctx = resolveActiveTableCell(state);
  if (!ctx || ctx.row !== 0) return false;

  const { $from } = state.selection;
  const atVisualTop = view ? view.endOfTextblock("up") : $from.parentOffset === 0;
  if (!atVisualTop) return false;

  let cellDepth = -1;
  for (let d = $from.depth; d >= 1; d -= 1) {
    const name = $from.node(d).type.name;
    if (name === "table_cell" || name === "table_header") {
      cellDepth = d;
      break;
    }
  }
  if (cellDepth > 0 && $from.index(cellDepth) > 0) {
    return false;
  }

  if (view) {
    return exitBlockNode(view, ctx.tablePos, ctx.tableNode.nodeSize, "before");
  }

  if (ctx.tablePos === 0) {
    const paragraphType = state.schema.nodes.paragraph;
    if (!paragraphType) return false;
    const tr = state.tr.insert(0, paragraphType.create());
    tr.setSelection(TextSelection.create(tr.doc, 1));
    dispatch?.(tr.scrollIntoView());
    return true;
  }
  const tr = state.tr.setSelection(TextSelection.near(state.doc.resolve(ctx.tablePos), -1));
  dispatch?.(tr.scrollIntoView());
  return true;
};

export type TableGridCell = string | { text: string; html?: string };

const RICH_CELL_TAG_RE = /<(?:strong|b|em|i|code|del|s|strike|a|sub|sup|mark)\b/i;
const UNSAFE_HREF_RE = /^\s*(?:javascript|vbscript|data):/i;

function sanitizeRichCellContainer(container: HTMLElement): void {
  // Replace `<br>` with a single space so GFM single-line table cells remain valid.
  container.querySelectorAll("br").forEach((br) => {
    br.replaceWith(document.createTextNode(" "));
  });

  // Unwrap unsafe anchor URLs while keeping their readable label text.
  container.querySelectorAll<HTMLAnchorElement>("a").forEach((anchor) => {
    const href = anchor.getAttribute("href")?.trim() ?? "";
    if (!href || UNSAFE_HREF_RE.test(href)) {
      anchor.replaceWith(...Array.from(anchor.childNodes));
    }
  });

  // Collapse multi-line indentation whitespace inside HTML table cells cleanly.
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    textNodes.push(current as Text);
    current = walker.nextNode();
  }
  for (const textNode of textNodes) {
    const raw = textNode.nodeValue ?? "";
    const inCode = Boolean(textNode.parentElement?.closest("code"));
    textNode.nodeValue = inCode ? raw.replace(/\r?\n+/g, " ") : raw.replace(/\s+/g, " ");
  }
}

function collectInlineNodesFromFragment(
  fragment: Fragment,
  schema: Schema,
  out: ProseMirrorNode[],
): void {
  for (let i = 0; i < fragment.childCount; i += 1) {
    const child = fragment.child(i);
    if (child.isInline) {
      if (child.type.name === "hard_break") {
        out.push(schema.text(" "));
      } else {
        out.push(child);
      }
      continue;
    }

    const beforeCount = out.length;
    if (child.content.size > 0) {
      if (beforeCount > 0) {
        const prev = out[beforeCount - 1];
        if (prev && (!prev.isText || !/\s$/.test(prev.text ?? ""))) {
          out.push(schema.text(" "));
        }
      }
      collectInlineNodesFromFragment(child.content, schema, out);
    }
  }
}

function trimEdgeSpacesFromInlineNodes(
  nodes: ProseMirrorNode[],
  schema: Schema,
): ProseMirrorNode[] {
  const result = [...nodes];
  while (result.length > 0) {
    const first = result[0];
    if (!first?.isText || !first.text) break;
    const trimmed = first.text.replace(/^\s+/, "");
    if (trimmed === first.text) break;
    if (trimmed.length === 0) {
      result.shift();
    } else {
      result[0] = schema.text(trimmed, first.marks);
      break;
    }
  }
  while (result.length > 0) {
    const last = result[result.length - 1];
    if (!last?.isText || !last.text) break;
    const trimmed = last.text.replace(/\s+$/, "");
    if (trimmed === last.text) break;
    if (trimmed.length === 0) {
      result.pop();
    } else {
      result[result.length - 1] = schema.text(trimmed, last.marks);
      break;
    }
  }
  return result;
}

function createTableCellParagraph(schema: Schema, cell: TableGridCell): ProseMirrorNode | null {
  const paragraph = schema.nodes.paragraph;
  if (!paragraph) return null;

  const rawText = (typeof cell === "string" ? cell : cell.text).trim();
  const rawHtml = typeof cell === "string" ? "" : (cell.html ?? "").trim();

  if (rawHtml && RICH_CELL_TAG_RE.test(rawHtml) && typeof document !== "undefined") {
    try {
      const container = document.createElement("div");
      container.innerHTML = rawHtml;
      sanitizeRichCellContainer(container);
      const slice = ProseMirrorDOMParser.fromSchema(schema).parseSlice(container);
      const collected: ProseMirrorNode[] = [];
      collectInlineNodesFromFragment(slice.content, schema, collected);
      const trimmed = trimEdgeSpacesFromInlineNodes(collected, schema);
      if (trimmed.length > 0) {
        return paragraph.createChecked(null, trimmed);
      }
    } catch {
      // Fall back cleanly to plain text if nested/exotic HTML violates table paragraph content rules.
    }
  }

  return rawText ? paragraph.create(null, schema.text(rawText)) : paragraph.createAndFill();
}

/**
 * Builds a schema-valid Milkdown GFM ProseMirror `table` node from a normalized
 * rectangular 2D cell matrix (row 0 becomes `table_header_row` + `table_header`).
 * Cells may be plain strings or `{ text, html }` descriptors preserving inline formatting.
 */
export function buildProseMirrorTableFromGrid(
  schema: Schema,
  grid: readonly (readonly TableGridCell[])[],
): ProseMirrorNode | null {
  if (grid.length < 2) return null;
  const colCount = grid[0]?.length ?? 0;
  if (colCount < 1) return null;

  const { table, table_header_row, table_row, table_header, table_cell, paragraph } = schema.nodes;
  if (!table || !table_row || !table_cell || !paragraph) {
    return null;
  }

  const headerRowType = table_header_row ?? table_row;
  const headerCellType = table_header ?? table_cell;

  const rowNodes: ProseMirrorNode[] = [];
  for (let r = 0; r < grid.length; r += 1) {
    const isHeader = r === 0;
    const cellType = isHeader ? headerCellType : table_cell;
    const rowType = isHeader ? headerRowType : table_row;
    const cells: ProseMirrorNode[] = [];

    for (let c = 0; c < colCount; c += 1) {
      const cellSpec = grid[r]?.[c] ?? "";
      const para = createTableCellParagraph(schema, cellSpec);
      const cell = cellType.createAndFill(null, para ? [para] : undefined);
      if (!cell) return null;
      cells.push(cell);
    }
    rowNodes.push(rowType.create(null, Fragment.fromArray(cells)));
  }

  return table.create(null, Fragment.fromArray(rowNodes));
}
