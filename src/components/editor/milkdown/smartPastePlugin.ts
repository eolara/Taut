import { parserCtx, prosePluginsCtx, SchemaReady } from "@milkdown/kit/core";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import { Fragment, Slice } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { isInTable } from "@milkdown/kit/prose/tables";
import type { EditorView } from "@milkdown/kit/prose/view";
import { normalizeAiLatexDelimiters } from "./mathSyntax";
import { buildProseMirrorTableFromGrid, type TableGridCell } from "./tableUtils";

const smartPastePluginKey = new PluginKey("taut-smart-paste");

const MAX_PASTED_TABLE_ROWS = 200;
const MAX_PASTED_TABLE_COLS = 20;

/**
 * Returns a normalized standalone HTTP(S) URL if `raw` is a single clean web URL
 * (no whitespace or newlines), or `null` otherwise.
 */
export function parseStandaloneHttpUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname) {
      return trimmed;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Strips noisy clipboard HTML boilerplate (Word/WPS/Feishu/browser meta/style/script tags,
 * fragment comments, empty Office `<o:p>` wrappers, tracking pixels, inline styling attributes,
 * and zero-width characters) while preserving semantic structure for ProseMirror paste parsing.
 */
export function cleanPastedHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(
      /<(?:meta|style|script|link|title)\b[^>]*>[\s\S]*?<\/(?:meta|style|script|link|title)>/gi,
      "",
    )
    .replace(/<(?:meta|link)\b[^>]*\/?>/gi, "")
    .replace(/<\/?o:p\b[^>]*>/gi, "")
    .replace(
      /<img\b[^>]*(?:width=["']?1["']?[^>]*height=["']?1["']?|height=["']?1["']?[^>]*width=["']?1["']?)[^>]*\/?>/gi,
      "",
    )
    .replace(/\s+(?:style|class|id|bgcolor|color|face|dir|data-pm-slice)=("[^"]*"|'[^']*')/gi, "")
    .replace(/[\u200B\uFEFF]/g, "");
}

function normalizeCellText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u200B\uFEFF]/g, "")
    .replace(/\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cellTextOf(cell: TableGridCell): string {
  return typeof cell === "string" ? cell : cell.text;
}

function normalizeGridRows<T extends TableGridCell>(rows: T[][], emptyCell: () => T): T[][] | null {
  // Trim trailing completely empty rows.
  let end = rows.length;
  while (end > 0 && rows[end - 1].every((cell) => cellTextOf(cell).length === 0)) {
    end -= 1;
  }
  const trimmed = rows.slice(0, end);
  if (trimmed.length < 2 || trimmed.length > MAX_PASTED_TABLE_ROWS) {
    return null;
  }

  let maxCols = 0;
  for (const row of trimmed) {
    if (row.length > maxCols) maxCols = row.length;
  }
  if (maxCols < 2 || maxCols > MAX_PASTED_TABLE_COLS) {
    return null;
  }

  return trimmed.map((row) => {
    if (row.length === maxCols) return row;
    return [...row, ...Array.from({ length: maxCols - row.length }, emptyCell)];
  });
}

/**
 * Parses tab-separated spreadsheet text (copied from Excel, WPS, Google Sheets, or DB grids)
 * into a clean rectangular 2D grid, supporting RFC-4180 quoted multi-line cells.
 * Returns `null` for ordinary prose or single-column text.
 */
export function parseTsvGrid(plainText: string): string[][] | null {
  const raw = plainText.replace(/\r\n?/g, "\n").trimEnd();
  if (!raw || !raw.includes("\t")) return null;
  // Never treat fenced Markdown code blocks as spreadsheets.
  if (/^\s*```/m.test(raw)) return null;

  const rows: string[][] = [];
  let currentRow: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === "\t") {
      currentRow.push(normalizeCellText(field));
      field = "";
    } else if (ch === "\n") {
      currentRow.push(normalizeCellText(field));
      rows.push(currentRow);
      currentRow = [];
      field = "";
    } else {
      field += ch;
    }
  }
  currentRow.push(normalizeCellText(field));
  rows.push(currentRow);

  // Require at least two rows that actually contain multiple columns so prose with a stray tab is ignored.
  const multiColRows = rows.filter((r) => r.length >= 2).length;
  if (multiColRows < 2) return null;

  return normalizeGridRows(rows, () => "");
}

export interface RichTableCell {
  text: string;
  html?: string;
}

/**
 * Extracts a rectangular 2D table matrix preserving each cell's cleaned inline HTML
 * (`<strong>`, `<code>`, `<a href>`, `<em>`, `<del>`, `<sub>`, `<sup>`, `<mark>`)
 * when clipboard HTML represents a standalone spreadsheet/web `<table>`.
 */
export function parseHtmlTableRichGrid(html: string): RichTableCell[][] | null {
  if (!html || !/<table\b/i.test(html) || typeof DOMParser === "undefined") {
    return null;
  }

  const doc = new DOMParser().parseFromString(cleanPastedHtml(html), "text/html");
  const tables = doc.body.querySelectorAll("table");
  if (tables.length !== 1) return null;

  const table = tables[0];
  // Only hijack paste as a pure table when there isn't substantial prose outside the table.
  const bodyClone = doc.body.cloneNode(true) as HTMLElement;
  bodyClone.querySelector("table")?.remove();
  const outsideText = (bodyClone.textContent ?? "").replace(/\s+/g, "").trim();
  if (outsideText.length > 24) {
    return null;
  }

  const trList = Array.from(table.querySelectorAll("tr"));
  const rows: RichTableCell[][] = [];
  const activeRowSpans: number[] = [];

  for (const tr of trList) {
    const cells = Array.from(tr.children).filter(
      (el) => el.tagName === "TD" || el.tagName === "TH",
    );
    if (cells.length === 0) continue;

    const rowValues: RichTableCell[] = [];
    let col = 0;

    const fillOccupiedCols = () => {
      while ((activeRowSpans[col] ?? 0) > 0) {
        rowValues.push({ text: "" });
        activeRowSpans[col] -= 1;
        col += 1;
      }
    };

    for (const cell of cells) {
      fillOccupiedCols();
      const text = normalizeCellText(cell.textContent ?? "");
      const cellHtml = cell.innerHTML.trim();
      const colSpan = Math.max(1, Math.min(8, Number(cell.getAttribute("colspan")) || 1));
      const rowSpan = Math.max(1, Math.min(20, Number(cell.getAttribute("rowspan")) || 1));

      for (let s = 0; s < colSpan; s += 1) {
        rowValues.push(s === 0 ? { text, html: cellHtml || undefined } : { text: "" });
        if (rowSpan > 1) {
          activeRowSpans[col] = Math.max(activeRowSpans[col] ?? 0, rowSpan - 1);
        }
        col += 1;
      }
    }

    while (col < activeRowSpans.length) {
      if ((activeRowSpans[col] ?? 0) > 0) {
        rowValues.push({ text: "" });
        activeRowSpans[col] -= 1;
      }
      col += 1;
    }

    rows.push(rowValues);
  }

  return normalizeGridRows(rows, () => ({ text: "" }));
}

/**
 * Extracts a clean rectangular 2D plain-text table matrix when clipboard HTML represents
 * a standalone spreadsheet/web `<table>`, expanding `colspan` cleanly.
 */
export function parseHtmlTableGrid(html: string): string[][] | null {
  const rich = parseHtmlTableRichGrid(html);
  if (!rich) return null;
  return rich.map((row) => row.map((cell) => cell.text));
}

const RICH_HTML_STRUCTURE_SELECTOR =
  "h1, h2, h3, h4, h5, h6, ul, ol, li, table, blockquote, strong, b, em, i, a[href], img, hr";

/**
 * Returns `true` when clipboard `text/html` is merely a styled or syntax-highlighted
 * plain-text wrapper (e.g. copied from VS Code, Cursor, GitHub code view, or terminals:
 * `<div style="font-family: Consolas">...</div>`) with zero semantic rich-text tags,
 * allowing Markdown in `text/plain` to be parsed cleanly instead of escaped.
 */
export function isPlainStyledHtmlWrapper(html: string): boolean {
  const trimmed = html.trim();
  if (!trimmed) return true;
  const cleaned = cleanPastedHtml(trimmed);
  if (typeof DOMParser === "undefined") {
    return !/<(?:h[1-6]|ul|ol|li|table|blockquote|strong|b|em|i|a|img|hr)\b/i.test(cleaned);
  }
  const doc = new DOMParser().parseFromString(cleaned, "text/html");
  return doc.body.querySelector(RICH_HTML_STRUCTURE_SELECTOR) === null;
}

/**
 * Heuristic detector for plain-text Markdown blocks copied from chat/docs/editors
 * (fenced code blocks, GFM pipe tables, ATX headings, task/bullet lists, callouts).
 */
export function shouldParsePastedPlainMarkdown(plainText: string): boolean {
  const normalized = plainText.replace(/\r\n?/g, "\n").trim();
  if (!normalized || normalized.length > 80_000) return false;

  // Fenced code block
  if (/^```[\w-]*\n[\s\S]*\n```$/m.test(normalized)) return true;
  // GFM pipe table (header + separator row)
  if (/^\|.+\|\n\|(?:\s*:?-{3,}:?\s*\|)+/m.test(normalized)) return true;
  // Multi-line ATX heading + content
  if (/^#{1,6}\s+\S+/m.test(normalized) && normalized.includes("\n")) return true;
  // Multi-line task list or bullet/ordered list (at least 2 items)
  const listItems = normalized.match(/^(?:[-*+]|\d+\.)\s+\S+/gm);
  if (listItems && listItems.length >= 2) return true;
  // Multi-line blockquote / GitHub callout
  if (/^>\s+\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/im.test(normalized)) return true;
  // Display math block (`$$...$$`)
  if (/^\s*\$\$\s*\n[\s\S]+?\n\s*\$\$\s*$/m.test(normalized)) return true;

  return false;
}

/**
 * Applies smart URL-over-selection paste in WYSIWYG mode:
 * if text is selected outside a code/math/frontmatter block and `plainText` is a
 * standalone HTTP(S) URL, wraps the selection in a `link` mark via one undoable transaction.
 */
export function trySmartPasteUrlOnSelection(view: EditorView, plainText: string): boolean {
  const url = parseStandaloneHttpUrl(plainText);
  if (!url) return false;

  const { state } = view;
  const { from, to, empty, $from } = state.selection;
  if (empty || from === to) return false;

  // Never turn code block / math block / frontmatter text into links.
  if ($from.parent.type.spec.code) return false;

  const linkType = state.schema.marks.link;
  if (!linkType) return false;

  const linkMark = linkType.create({ href: url, title: "" });
  view.dispatch(state.tr.addMark(from, to, linkMark).scrollIntoView());
  return true;
}

export const smartPastePlugin: MilkdownPlugin = (ctx) => async () => {
  await ctx.wait(SchemaReady);

  let forcePlainTextPasteUntil = 0;

  const plugin = new Plugin({
    key: smartPastePluginKey,
    props: {
      handleDOMEvents: {
        keydown(_view, event) {
          // Track Shift+Ctrl+V / Shift+Cmd+V so users can always paste literal plain text.
          if (
            (event.ctrlKey || event.metaKey) &&
            event.shiftKey &&
            event.key.toLowerCase() === "v"
          ) {
            forcePlainTextPasteUntil = Date.now() + 400;
          }
          return false;
        },
      },
      transformPastedHTML(html) {
        return cleanPastedHtml(html);
      },
      handlePaste(view, event) {
        const clipboard = event.clipboardData;
        if (!clipboard) return false;

        // Let imagePastePlugin handle binary image pastes first.
        const hasImageFile = Array.from(clipboard.files ?? []).some((f) =>
          f.type.startsWith("image/"),
        );
        if (hasImageFile) return false;

        const { $from } = view.state.selection;
        // Inside code blocks, math blocks, or frontmatter always paste literal plain text.
        if ($from.parent.type.spec.code) return false;

        const plain = clipboard.getData("text/plain");
        const html = clipboard.getData("text/html");

        // Explicit Shift+Mod+V bypasses all rich/smart transformations and inserts raw plain text,
        // splitting multi-line pastes into separate paragraphs instead of collapsing lines into one `<p>`.
        if (Date.now() <= forcePlainTextPasteUntil) {
          forcePlainTextPasteUntil = 0;
          if (plain) {
            event.preventDefault();
            const normalizedPlain = plain.replace(/\r\n?/g, "\n");
            const paragraphType = view.state.schema.nodes.paragraph;
            if (normalizedPlain.includes("\n") && paragraphType && !isInTable(view.state)) {
              const lines = normalizedPlain.split("\n");
              const nodes = lines.map((line) =>
                line.length > 0
                  ? paragraphType.create(null, view.state.schema.text(line))
                  : paragraphType.create(),
              );
              const slice = new Slice(Fragment.fromArray(nodes), 1, 1);
              view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
            } else {
              view.dispatch(view.state.tr.insertText(normalizedPlain).scrollIntoView());
            }
            return true;
          }
          return false;
        }

        // 1. URL over text selection -> wrap selection as link mark.
        if (plain && trySmartPasteUrlOnSelection(view, plain)) {
          event.preventDefault();
          return true;
        }

        // Do not nest tables inside an existing table cell.
        const inTable = isInTable(view.state);

        // 2. Excel / WPS / Google Sheets / standalone HTML table -> clean GFM table node
        //    preserving inline formatting & links inside HTML table cells.
        if (!inTable) {
          const grid =
            (html ? parseHtmlTableRichGrid(html) : null) ?? (plain ? parseTsvGrid(plain) : null);
          if (grid) {
            const tableNode = buildProseMirrorTableFromGrid(view.state.schema, grid);
            if (tableNode) {
              event.preventDefault();
              view.dispatch(view.state.tr.replaceSelectionWith(tableNode).scrollIntoView());
              return true;
            }
          }
        }

        // 3. Plain-text Markdown (including code-editor styled HTML wrappers such as VS Code /
        //    Cursor / terminals) or AI LaTeX snippet -> normalize `\(...\)`/`\[...\]` and parse.
        if (!inTable && plain) {
          const normalizedPlain = normalizeAiLatexDelimiters(plain);
          const convertedAiLatex = normalizedPlain !== plain;
          const plainStyledHtml = !html || isPlainStyledHtmlWrapper(html);
          const shouldParse =
            (convertedAiLatex && (!html || !/<table\b/i.test(html))) ||
            (plainStyledHtml && shouldParsePastedPlainMarkdown(normalizedPlain));

          if (shouldParse) {
            try {
              const parser = ctx.get(parserCtx);
              const parsedDoc = parser(normalizedPlain);
              if (parsedDoc && parsedDoc.content.size > 0) {
                event.preventDefault();
                const tr = view.state.tr.replaceSelection(new Slice(parsedDoc.content, 0, 0));
                view.dispatch(tr.scrollIntoView());
                return true;
              }
            } catch {
              // Fall back cleanly to default paste on parse edge cases.
            }
          }
        }

        return false;
      },
    },
  });

  ctx.update(prosePluginsCtx, (prev) => [...prev, plugin]);
};
