import { prosePluginsCtx, SchemaReady } from "@milkdown/kit/core";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import type { Mark } from "@milkdown/kit/prose/model";
import { type EditorState, Plugin, PluginKey } from "@milkdown/kit/prose/state";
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
    const delims = getMarkDelimiters(mark);
    if (!delims) continue;

    // Walk direct children of parent textblock to find the maximal contiguous span containing cursorPos.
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
      spans.push({
        markName: mark.type.name,
        from: matchedFrom,
        to: matchedTo,
        openToken: delims.open,
        closeToken: delims.close,
      });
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
          if (tryEscapeTrailingMarkOnArrowRight(view)) {
            event.preventDefault();
            return true;
          }
        } else if (event.key === "ArrowLeft") {
          if (tryEnterAdjacentInlineMath(view, "left")) {
            event.preventDefault();
            return true;
          }
        } else if (event.key === "Backspace") {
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
