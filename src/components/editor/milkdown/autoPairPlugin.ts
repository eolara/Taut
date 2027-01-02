import { prosePluginsCtx, SchemaReady } from "@milkdown/kit/core";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import { toggleMark } from "@milkdown/kit/prose/commands";
import { closeHistory } from "@milkdown/kit/prose/history";
import { Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { useSettingsStore } from "@/stores/settingsStore";
import { isImeComposing } from "./imeSafeRules";

const autoPairPluginKey = new PluginKey("taut-auto-pair");

/** Pairs auto-inserted on an empty caret (excludes single `'` to avoid breaking English contractions like `don't`). */
export const AUTO_PAIR_OPENERS: Readonly<Record<string, string>> = {
  "(": ")",
  "[": "]",
  "{": "}",
  '"': '"',
  "（": "）",
  "「": "」",
  "“": "”",
  "《": "》",
};

/** Pairs supported when wrapping a non-empty text selection. */
export const SELECTION_WRAP_PAIRS: Readonly<Record<string, string>> = {
  ...AUTO_PAIR_OPENERS,
  "'": "'",
};

const AUTO_PAIR_CLOSERS = new Set<string>(Object.values(AUTO_PAIR_OPENERS));

const SELECTION_MARK_KEYS: Readonly<Record<string, string>> = {
  "*": "emphasis",
  "`": "inlineCode",
  "=": "highlight",
  "~": "strike_through",
};

const ALLOW_AUTO_PAIR_BEFORE_RE = /^[\s)\]}.,;:!?，。；：！？）」”》]*$/;

/**
 * Pure helper determining whether an empty caret auto-pair should trigger
 * given the character immediately following the caret.
 */
export function shouldAutoPairBeforeChar(charAfter: string): boolean {
  return charAfter.length === 0 || ALLOW_AUTO_PAIR_BEFORE_RE.test(charAfter);
}

function tryWrapSelectionWithMarkOrMath(view: EditorView, text: string): boolean {
  const { state } = view;
  const { from, to, empty, $from } = state.selection;
  if (empty || from === to || $from.parent.type.spec.code) {
    return false;
  }

  if (text === "$") {
    const mathInlineType = state.schema.nodes.math_inline;
    const selectedText = state.doc.textBetween(from, to, " ").trim();
    if (!mathInlineType || !selectedText || selectedText.includes("\n")) {
      return false;
    }
    const node = mathInlineType.create({ value: selectedText });
    view.dispatch(state.tr.replaceSelectionWith(node).scrollIntoView());
    return true;
  }

  const markName = SELECTION_MARK_KEYS[text];
  if (!markName) return false;
  const markType = state.schema.marks[markName];
  if (!markType) return false;
  return toggleMark(markType)(state, view.dispatch);
}

export function tryHandleAutoPairInput(
  view: EditorView,
  from: number,
  to: number,
  text: string,
): boolean {
  if (!useSettingsStore.getState().autoPairSymbols) {
    return false;
  }
  if (isImeComposing(view) || text.length !== 1) {
    return false;
  }

  const { state } = view;
  const { $from } = state.selection;
  // Never interfere inside code blocks, math blocks, frontmatter, or inline code spans.
  if ($from.parent.type.spec.code) {
    return false;
  }
  const inlineCodeMark = state.schema.marks.inlineCode;
  if (inlineCodeMark && from === to && inlineCodeMark.isInSet($from.marks())) {
    return false;
  }

  // 1. Non-empty selection: wrap with bracket/quote pair or toggle inline Markdown format.
  if (from < to) {
    if (tryWrapSelectionWithMarkOrMath(view, text)) {
      return true;
    }
    const closer = SELECTION_WRAP_PAIRS[text];
    if (!closer) return false;

    const tr = state.tr;
    tr.insertText(closer, to, to);
    tr.insertText(text, from, from);
    tr.setSelection(TextSelection.create(tr.doc, from + text.length, to + text.length));
    view.dispatch(tr.scrollIntoView());
    return true;
  }

  // 2. Empty caret: skip over an already-present closing delimiter instead of duplicating it.
  const charAfter =
    to < state.doc.content.size
      ? state.doc.textBetween(to, Math.min(to + 1, state.doc.content.size))
      : "";

  if (AUTO_PAIR_CLOSERS.has(text) && charAfter === text) {
    // For symmetric `"`, only skip over if we're closing an opening quote in the same paragraph.
    if (text === '"') {
      const beforeInBlock = $from.parent.textBetween(0, $from.parentOffset, "\n", "\uFFFC");
      const quoteCount = (beforeInBlock.match(/"/g) ?? []).length;
      if (quoteCount % 2 === 1) {
        view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, to + 1)));
        return true;
      }
    } else {
      view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, to + 1)));
      return true;
    }
  }

  // 3. Empty caret: auto-insert matching closing bracket/quote when followed by whitespace/boundary.
  const autoCloser = AUTO_PAIR_OPENERS[text];
  if (!autoCloser) return false;
  if (!shouldAutoPairBeforeChar(charAfter)) return false;

  // Avoid auto-pairing `"` immediately after an alphanumeric character (e.g. inch symbol `5"`).
  if (text === '"' && $from.parentOffset > 0) {
    const charBefore = $from.parent.textBetween(
      $from.parentOffset - 1,
      $from.parentOffset,
      "\n",
      "\uFFFC",
    );
    if (/[A-Za-z0-9]/.test(charBefore)) {
      return false;
    }
  }

  // Split opener and auto-inserted closer across a history boundary so a single Ctrl+Z
  // reverts only the auto-inserted closing delimiter while preserving the typed opener.
  const openTr = state.tr.insertText(text, from, to);
  openTr.setSelection(TextSelection.create(openTr.doc, from + text.length));
  view.dispatch(openTr);

  const closePos = from + text.length;
  const closeTr = closeHistory(view.state.tr).insertText(autoCloser, closePos, closePos);
  closeTr.setSelection(TextSelection.create(closeTr.doc, closePos));
  view.dispatch(closeTr.scrollIntoView());
  // Seal the closer's history group so subsequent typing inside the pair does not merge with it.
  view.dispatch(closeHistory(view.state.tr));
  return true;
}

export function tryHandlePairedBackspace(view: EditorView): boolean {
  if (!useSettingsStore.getState().autoPairSymbols) {
    return false;
  }
  if (isImeComposing(view)) {
    return false;
  }

  const { state } = view;
  const { selection } = state;
  if (!selection.empty) return false;
  const { $from, from } = selection;
  if (
    $from.parent.type.spec.code ||
    $from.parentOffset === 0 ||
    $from.parentOffset >= $from.parent.content.size
  ) {
    return false;
  }

  const charBefore = $from.parent.textBetween(
    $from.parentOffset - 1,
    $from.parentOffset,
    "\n",
    "\uFFFC",
  );
  const charAfter = $from.parent.textBetween(
    $from.parentOffset,
    $from.parentOffset + 1,
    "\n",
    "\uFFFC",
  );
  if (!charBefore || !charAfter) return false;

  if (AUTO_PAIR_OPENERS[charBefore] === charAfter) {
    view.dispatch(state.tr.delete(from - 1, from + 1).scrollIntoView());
    return true;
  }

  return false;
}

export const autoPairPlugin: MilkdownPlugin = (ctx) => async () => {
  await ctx.wait(SchemaReady);

  const plugin = new Plugin({
    key: autoPairPluginKey,
    props: {
      handleTextInput(view, from, to, text) {
        return tryHandleAutoPairInput(view, from, to, text);
      },
      handleKeyDown(view, event) {
        if (event.isComposing) return false;
        if (event.key === "Backspace" && !event.ctrlKey && !event.metaKey && !event.altKey) {
          return tryHandlePairedBackspace(view);
        }
        return false;
      },
    },
  });

  ctx.update(prosePluginsCtx, (prev) => [...prev, plugin]);
};
