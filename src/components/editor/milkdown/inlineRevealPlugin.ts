import { prosePluginsCtx, SchemaReady } from "@milkdown/kit/core";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import type { Mark, Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { type EditorState, Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { useSettingsStore } from "@/stores/settingsStore";
import { imeGuardPluginKey, isImeComposing } from "./imeSafeRules";

export const inlineRevealPluginKey = new PluginKey<DecorationSet>("taut-inline-syntax-reveal");
export const INLINE_REVEAL_REFRESH_EVENT = "taut:inline-reveal-refresh";
export const ENTER_INLINE_MATH_EVENT = "taut:enter-inline-math";

export interface RevealedMarkSpan {
  markName: string;
  from: number;
  to: number;
  openToken: string;
  closeToken: string;
}

const MARK_ORDER: Record<string, number> = {
  link: 0,
  highlight: 1,
  strike_through: 2,
  strong: 3,
  emphasis: 4,
  subscript: 5,
  superscript: 6,
  inlineCode: 7,
};

const UNWRAP_ELIGIBLE_MARKS = new Set<string>([
  "strong",
  "emphasis",
  "strike_through",
  "inlineCode",
  "highlight",
  "subscript",
  "superscript",
]);

function getMarkDelimiters(mark: Mark): { open: string; close: string } | null {
  switch (mark.type.name) {
    case "strong":
      return { open: "**", close: "**" };
    case "emphasis":
      return { open: "*", close: "*" };
    case "strike_through":
      return { open: "~~", close: "~~" };
    case "inlineCode":
      return { open: "`", close: "`" };
    case "highlight":
      return { open: "==", close: "==" };
    case "subscript":
      return { open: "~", close: "~" };
    case "superscript":
      return { open: "^", close: "^" };
    case "link": {
      const rawHref = typeof mark.attrs.href === "string" ? mark.attrs.href.trim() : "";
      const compactHref = rawHref.length > 36 ? `${rawHref.slice(0, 35)}…` : rawHref;
      return { open: "[", close: compactHref ? `](${compactHref})` : "]()" };
    }
    default:
      return null;
  }
}

function findMarkSpanAtPos(
  parent: ProseMirrorNode,
  parentStart: number,
  cursorPos: number,
  mark: Mark,
): RevealedMarkSpan | null {
  const delims = getMarkDelimiters(mark);
  if (!delims) return null;

  let runStart = -1;
  let runEnd = -1;
  let matchedFrom = -1;
  let matchedTo = -1;
  let offset = parentStart;

  for (let i = 0; i < parent.childCount; i += 1) {
    const child = parent.child(i);
    const childFrom = offset;
    const childTo = offset + child.nodeSize;
    offset = childTo;

    const hasMark = mark.isInSet(child.marks);
    if (hasMark) {
      if (runStart < 0) runStart = childFrom;
      runEnd = childTo;
    } else {
      if (runStart >= 0 && cursorPos >= runStart && cursorPos <= runEnd) {
        matchedFrom = runStart;
        matchedTo = runEnd;
        break;
      }
      runStart = -1;
      runEnd = -1;
    }
  }
  if (matchedFrom < 0 && runStart >= 0 && cursorPos >= runStart && cursorPos <= runEnd) {
    matchedFrom = runStart;
    matchedTo = runEnd;
  }

  if (matchedFrom >= 0 && matchedTo > matchedFrom) {
    return {
      markName: mark.type.name,
      from: matchedFrom,
      to: matchedTo,
      openToken: delims.open,
      closeToken: delims.close,
    };
  }
  return null;
}

/**
 * Computes the maximal contiguous inline mark spans covering the collapsed caret,
 * ordered outer-to-inner for accurate Markdown delimiter pairing (e.g. `***bold italic***`).
 * Pure read-only helper — never mutates document state or undo history.
 */
export function findActiveInlineMarkSpans(state: EditorState): RevealedMarkSpan[] {
  const { selection } = state;
  if (!selection.empty) return [];

  const { $from } = selection;
  const parent = $from.parent;
  if (!parent.isTextblock || parent.type.spec.code) {
    return [];
  }

  const cursorPos = $from.pos;
  const parentStart = $from.start();

  // If the user explicitly cleared storedMarks (e.g. escaped out of inline code via ArrowRight),
  // honor that empty storedMarks set instead of re-revealing the escaped mark.
  let candidateMarks: readonly Mark[];
  if (state.storedMarks !== null) {
    candidateMarks = state.storedMarks;
  } else {
    const beforeMarks = $from.marks();
    const afterMarks = $from.nodeAfter?.marks ?? [];
    // Include marks present at cursor or immediately starting at cursor (when at opening edge).
    const merged: Mark[] = [...beforeMarks];
    for (const m of afterMarks) {
      if (!merged.some((existing) => existing.eq(m))) {
        merged.push(m);
      }
    }
    candidateMarks = merged;
  }

  if (candidateMarks.length === 0) return [];

  const spans: RevealedMarkSpan[] = [];
  for (const mark of candidateMarks) {
    const span = findMarkSpanAtPos(parent, parentStart, cursorPos, mark);
    if (span) {
      spans.push(span);
    }
  }

  // Outer spans first (wider span first, tie-broken by canonical Markdown nesting order).
  spans.sort((a, b) => {
    const widthDiff = b.to - b.from - (a.to - a.from);
    if (widthDiff !== 0) return widthDiff;
    return (MARK_ORDER[a.markName] ?? 99) - (MARK_ORDER[b.markName] ?? 99);
  });

  return spans;
}

function createSyntaxWidget(token: string, markName: string, edge: "open" | "close"): HTMLElement {
  const span = document.createElement("span");
  span.className = "taut-inline-syntax taut-no-print";
  span.dataset.mark = markName;
  span.dataset.edge = edge;
  span.setAttribute("aria-hidden", "true");
  span.contentEditable = "false";
  span.textContent = token;
  return span;
}

export function buildInlineRevealDecorations(state: EditorState, enabled: boolean): DecorationSet {
  if (!enabled) return DecorationSet.empty;

  const spans = findActiveInlineMarkSpans(state);
  if (spans.length === 0) return DecorationSet.empty;

  const widgets: Decoration[] = [];
  spans.forEach((span, idx) => {
    widgets.push(
      Decoration.widget(
        span.from,
        () => createSyntaxWidget(span.openToken, span.markName, "open"),
        {
          side: -100 + idx,
          ignoreSelection: true,
          key: `taut-syn-open-${span.markName}-${span.from}-${idx}`,
        },
      ),
    );
    widgets.push(
      Decoration.widget(
        span.to,
        () => createSyntaxWidget(span.closeToken, span.markName, "close"),
        {
          side: 100 - idx,
          ignoreSelection: true,
          key: `taut-syn-close-${span.markName}-${span.to}-${idx}`,
        },
      ),
    );
  });

  return DecorationSet.create(state.doc, widgets);
}

function tryEnterAdjacentInlineMath(view: EditorView, direction: "right" | "left"): boolean {
  const { selection } = view.state;
  if (!selection.empty) return false;
  const { $from } = selection;

  const targetNode = direction === "right" ? $from.nodeAfter : $from.nodeBefore;
  if (!targetNode || targetNode.type.name !== "math_inline") {
    return false;
  }

  const nodePos = direction === "right" ? $from.pos : $from.pos - targetNode.nodeSize;
  const dom = view.nodeDOM(nodePos);
  if (!(dom instanceof HTMLElement)) {
    return false;
  }

  dom.dispatchEvent(
    new CustomEvent(ENTER_INLINE_MATH_EVENT, {
      detail: { edge: direction === "right" ? "start" : "end" },
    }),
  );
  return true;
}

function tryEscapeLeadingMarkOnArrowLeft(view: EditorView): boolean {
  const { state } = view;
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false;
  if ($from.parentOffset !== 0) return false;

  if (findActiveInlineMarkSpans(state).length === 0) return false;
  view.dispatch(state.tr.setStoredMarks([]));
  return true;
}

function tryReenterLeadingMarkOnArrowRight(view: EditorView): boolean {
  const { state } = view;
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false;
  if ($from.parentOffset !== 0) return false;
  if (state.storedMarks === null || state.storedMarks.length > 0) return false;

  const afterNode = $from.nodeAfter;
  if (!afterNode || !afterNode.marks.some((m) => getMarkDelimiters(m) !== null)) {
    return false;
  }

  view.dispatch(state.tr.setStoredMarks(afterNode.marks));
  return true;
}

function tryEscapeTrailingMarkOnEnd(view: EditorView): boolean {
  const { state } = view;
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false;
  if (!view.endOfTextblock("down")) return false;

  const lastChild = $from.parent.lastChild;
  const trailingHasRevealable = Boolean(
    lastChild && lastChild.marks.some((m) => getMarkDelimiters(m) !== null),
  );
  const activeAtEnd =
    $from.parentOffset === $from.parent.content.size &&
    (state.storedMarks ?? $from.marks()).some((m) => getMarkDelimiters(m) !== null);
  if (!trailingHasRevealable && !activeAtEnd) return false;

  const endPos = $from.end();
  const tr = state.tr.setSelection(TextSelection.create(state.doc, endPos)).setStoredMarks([]);
  view.dispatch(tr.scrollIntoView());
  return true;
}

function tryReenterTrailingMarkOnArrowLeft(view: EditorView): boolean {
  const { state } = view;
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false;
  if ($from.parentOffset !== $from.parent.content.size) return false;
  if (state.storedMarks === null || state.storedMarks.length > 0) return false;

  const beforeNode = $from.nodeBefore;
  if (!beforeNode || !beforeNode.marks.some((m) => getMarkDelimiters(m) !== null)) {
    return false;
  }

  view.dispatch(state.tr.setStoredMarks(beforeNode.marks));
  return true;
}

function tryEscapeTrailingMarkOnArrowRight(view: EditorView): boolean {
  const { state } = view;
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code) return false;

  // Only intercept when caret is at the very end of the textblock AND still carries active inline marks.
  if ($from.parentOffset !== $from.parent.content.size) return false;
  const activeMarks = state.storedMarks !== null ? state.storedMarks : $from.marks();
  const hasRevealableMark = activeMarks.some((m) => getMarkDelimiters(m) !== null);
  if (!hasRevealableMark) return false;

  view.dispatch(state.tr.setStoredMarks([]));
  return true;
}

/**
 * Unwraps the innermost inline mark immediately preceding the caret when the caret sits
 * OUTSIDE that mark's closing delimiter (e.g. `hi **bold**|` after `End` or `ArrowRight`),
 * turning `**bold**` into literal `**bold*` in a single undoable transaction.
 * Does NOT trigger when the caret is inside the mark (where Backspace deletes text normally).
 */
function tryUnwrapMarkOnClosingBackspace(view: EditorView): boolean {
  const { state } = view;
  const { selection } = state;
  if (!selection.empty) return false;

  const { $from } = selection;
  if (!$from.parent.isTextblock || $from.parent.type.spec.code || $from.parentOffset === 0) {
    return false;
  }

  const beforeNode = $from.nodeBefore;
  if (!beforeNode || beforeNode.marks.length === 0) return false;

  const activeMarks = state.storedMarks !== null ? state.storedMarks : $from.marks();
  const candidates: Array<{ mark: Mark; span: RevealedMarkSpan }> = [];

  for (const mark of beforeNode.marks) {
    if (!UNWRAP_ELIGIBLE_MARKS.has(mark.type.name)) continue;
    if (activeMarks.some((active) => active.eq(mark))) continue;
    const span = findMarkSpanAtPos($from.parent, $from.start(), $from.pos, mark);
    if (span && span.to === $from.pos) {
      candidates.push({ mark, span });
    }
  }

  if (candidates.length === 0) return false;

  candidates.sort((a, b) => {
    const widthDiff = b.span.to - b.span.from - (a.span.to - a.span.from);
    if (widthDiff !== 0) return widthDiff;
    return (MARK_ORDER[a.span.markName] ?? 99) - (MARK_ORDER[b.span.markName] ?? 99);
  });

  const target = candidates[candidates.length - 1];
  if (!target) return false;

  const { mark, span } = target;
  const outerMarks = beforeNode.marks.filter((m) => !m.eq(mark));
  const closeRemainder = span.closeToken.slice(0, -1);

  const tr = state.tr.removeMark(span.from, span.to, mark.type);
  if (closeRemainder.length > 0) {
    tr.insert(span.to, state.schema.text(closeRemainder, outerMarks));
  }
  tr.insert(span.from, state.schema.text(span.openToken, outerMarks));

  const nextPos = Math.min(
    span.to + span.openToken.length + closeRemainder.length,
    tr.doc.content.size,
  );
  tr.setSelection(TextSelection.create(tr.doc, nextPos));
  tr.setStoredMarks(outerMarks);
  view.dispatch(tr.scrollIntoView());
  return true;
}

function countGraphemes(text: string): number {
  if (!text) return 0;
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    let count = 0;
    for (const _ of segmenter.segment(text)) {
      count += 1;
      if (count > 1) return count;
    }
    return count;
  }
  return Array.from(text).length;
}

function tryCleanLastCharMarkOnBackspace(view: EditorView): boolean {
  const { state } = view;
  const { selection } = state;
  if (!selection.empty) return false;

  const spans = findActiveInlineMarkSpans(state);
  if (spans.length === 0) return false;

  const cursorPos = selection.$from.pos;
  // If cursor is right after the final remaining grapheme (including multi-code-unit Emoji)
  // of the innermost revealed mark, delete that grapheme AND remove that mark from storedMarks
  // so no ghost mark lingers behind while preserving any outer enclosing marks.
  const innermost = spans[spans.length - 1];
  if (innermost && cursorPos === innermost.to) {
    const spanText = state.doc.textBetween(innermost.from, innermost.to);
    if (countGraphemes(spanText) === 1) {
      const activeMarks = state.storedMarks ?? selection.$from.marks();
      const remainingMarks = activeMarks.filter((m) => m.type.name !== innermost.markName);
      const tr = state.tr.delete(innermost.from, innermost.to).setStoredMarks(remainingMarks);
      view.dispatch(tr.scrollIntoView());
      return true;
    }
  }
  return false;
}

export const inlineRevealPlugin: MilkdownPlugin = (ctx) => async () => {
  await ctx.wait(SchemaReady);

  const isRevealEnabled = () => useSettingsStore.getState().inlineSyntaxReveal;

  const plugin = new Plugin<DecorationSet>({
    key: inlineRevealPluginKey,
    state: {
      init(_config, state) {
        return buildInlineRevealDecorations(state, isRevealEnabled());
      },
      apply(tr, prev, _oldState, newState) {
        const imeState = imeGuardPluginKey.getState(newState);
        // Freeze widget decorations during active CJK IME composition so candidate windows never jump.
        if (imeState?.composing) {
          return prev.map(tr.mapping, tr.doc);
        }
        return buildInlineRevealDecorations(newState, isRevealEnabled());
      },
    },
    view(editorView) {
      const handleRefresh = () => {
        if (editorView.isDestroyed) return;
        editorView.dispatch(editorView.state.tr.setMeta(inlineRevealPluginKey, { refresh: true }));
      };
      window.addEventListener(INLINE_REVEAL_REFRESH_EVENT, handleRefresh);
      return {
        destroy() {
          window.removeEventListener(INLINE_REVEAL_REFRESH_EVENT, handleRefresh);
        },
      };
    },
    props: {
      decorations(state) {
        return inlineRevealPluginKey.getState(state) ?? DecorationSet.empty;
      },
      handleKeyDown(view, event) {
        if (isImeComposing(view)) return false;
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false;

        if (event.key === "ArrowRight") {
          if (tryEnterAdjacentInlineMath(view, "right")) {
            event.preventDefault();
            return true;
          }
          if (tryReenterLeadingMarkOnArrowRight(view)) {
            event.preventDefault();
            return true;
          }
          if (tryEscapeTrailingMarkOnArrowRight(view)) {
            event.preventDefault();
            return true;
          }
        } else if (event.key === "ArrowLeft") {
          if (tryEnterAdjacentInlineMath(view, "left")) {
            event.preventDefault();
            return true;
          }
          if (tryEscapeLeadingMarkOnArrowLeft(view)) {
            event.preventDefault();
            return true;
          }
          if (tryReenterTrailingMarkOnArrowLeft(view)) {
            event.preventDefault();
            return true;
          }
        } else if (event.key === "End") {
          if (tryEscapeTrailingMarkOnEnd(view)) {
            event.preventDefault();
            return true;
          }
        } else if (event.key === "Backspace") {
          if (tryUnwrapMarkOnClosingBackspace(view)) {
            event.preventDefault();
            return true;
          }
          if (tryCleanLastCharMarkOnBackspace(view)) {
            event.preventDefault();
            return true;
          }
        }
        return false;
      },
    },
  });

  ctx.update(prosePluginsCtx, (prev) => [...prev, plugin]);
};
