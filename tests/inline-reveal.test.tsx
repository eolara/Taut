// @vitest-environment jsdom
import { editorViewCtx } from "@milkdown/kit/core";
import { undoDepth } from "@milkdown/kit/prose/history";
import { TextSelection } from "@milkdown/kit/prose/state";
import { getMarkdown } from "@milkdown/kit/utils";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createMilkdownEditor } from "@/components/editor/milkdown/createMilkdownEditor";
import { imeGuardPluginKey } from "@/components/editor/milkdown/imeSafeRules";
import {
  findActiveInlineMarkSpans,
  INLINE_REVEAL_REFRESH_EVENT,
  inlineRevealPluginKey,
} from "@/components/editor/milkdown/inlineRevealPlugin";
import { buildRichTextHtml } from "@/services/export-actions";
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

beforeEach(() => {
  useSettingsStore.setState({ inlineSyntaxReveal: true });
});

afterEach(() => {
  useSettingsStore.setState({ inlineSyntaxReveal: true });
});

describe("Module 4: IME-safe inline live-preview syntax reveal", () => {
  it("reveals paired Markdown delimiters for bold, nested bold-italic, code, highlight, strike, and links without polluting undo history or rich-text export", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);

    let changeCount = 0;
    const md =
      "Plain ***combo*** and ==glow== and ~~old~~ and `code` and [Taut](https://taut.dev)\n";

    const editor = await createMilkdownEditor({
      root,
      defaultValue: md,
      getAssetToken: () => null,
      getPlatform: () => "web",
      onChange: () => {
        changeCount += 1;
      },
    });

    try {
      const findTextPos = (needle: string): number => {
        let found = 1;
        editor.action((ctx) => {
          const view = ctx.get(editorViewCtx);
          view.state.doc.descendants((node, pos) => {
            if (node.isText && node.text?.includes(needle)) {
              found = pos + node.text.indexOf(needle) + 1;
              return false;
            }
            return true;
          });
        });
        return found;
      };

      const moveTo = (needle: string) => {
        const pos = findTextPos(needle);
        editor.action((ctx) => {
          const view = ctx.get(editorViewCtx);
          view.dispatch(
            view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos))),
          );
        });
      };

      // 1. Inside nested ***combo*** -> both strong (**) and emphasis (*) spans wrap ONLY "combo"
      moveTo("combo");
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const spans = findActiveInlineMarkSpans(view.state);
        expect(spans.map((s) => s.openToken)).toEqual(["**", "*"]);
        expect(spans.map((s) => s.closeToken)).toEqual(["**", "*"]);
        for (const span of spans) {
          expect(view.state.doc.textBetween(span.from, span.to)).toBe("combo");
        }
        expect(undoDepth(view.state)).toBe(0);
      });
      const syntaxNodes = Array.from(root.querySelectorAll(".taut-inline-syntax")).map(
        (el) => el.textContent,
      );
      expect(syntaxNodes).toEqual(["**", "*", "*", "**"]);
      expect(root.querySelector(".ProseMirror p")?.textContent).toContain("Plain ***combo*** and");

      // 2. Rich-text copy / HTML export strips `.taut-inline-syntax` completely
      const richSnapshot = buildRichTextHtml(root.querySelector(".ProseMirror")!);
      expect(richSnapshot.html).not.toContain("taut-inline-syntax");
      expect(richSnapshot.plainText).not.toContain("***");

      // 3. Inside ==glow==, ~~old~~, `code`, and [Taut](https://taut.dev)
      moveTo("glow");
      expect(
        Array.from(root.querySelectorAll(".taut-inline-syntax")).map((el) => el.textContent),
      ).toEqual(["==", "=="]);

      moveTo("old");
      expect(
        Array.from(root.querySelectorAll(".taut-inline-syntax")).map((el) => el.textContent),
      ).toEqual(["~~", "~~"]);

      moveTo("code");
      expect(
        Array.from(root.querySelectorAll(".taut-inline-syntax")).map((el) => el.textContent),
      ).toEqual(["`", "`"]);
      // Inline code natively disables browser spellcheck to prevent false red squiggles.
      expect(root.querySelector(".ProseMirror code")?.getAttribute("spellcheck")).toBe("false");

      moveTo("Taut");
      expect(
        Array.from(root.querySelectorAll(".taut-inline-syntax")).map((el) => el.textContent),
      ).toEqual(["[", "](https://taut.dev)"]);

      // 4. Moving to plain text clears all widgets and never dirtied the document
      moveTo("Plain");
      expect(root.querySelectorAll(".taut-inline-syntax").length).toBe(0);
      expect(changeCount).toBe(0);

      // 5. Freezing decorations during active CJK IME composition prevents DOM churn
      moveTo("glow");
      const beforeImeDecoCount = root.querySelectorAll(".taut-inline-syntax").length;
      expect(beforeImeDecoCount).toBe(2);

      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const imeState = imeGuardPluginKey.getState(view.state);
        expect(imeState).toBeTruthy();
        if (imeState) imeState.composing = true;
        // Move caret to Plain while composing -> decorations remain frozen without DOM tear-down
        const plainPos = findTextPos("Plain");
        view.dispatch(
          view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(plainPos))),
        );
        const decos = inlineRevealPluginKey.getState(view.state);
        expect(decos?.find().length).toBe(2);
        if (imeState) imeState.composing = false;
      });

      // 6. Disabling inlineSyntaxReveal clears markers reactively via refresh event
      moveTo("glow");
      expect(root.querySelectorAll(".taut-inline-syntax").length).toBe(2);
      useSettingsStore.setState({ inlineSyntaxReveal: false });
      window.dispatchEvent(new CustomEvent(INLINE_REVEAL_REFRESH_EVENT));
      expect(root.querySelectorAll(".taut-inline-syntax").length).toBe(0);

      // Original Markdown remained untouched throughout
      expect(editor.action(getMarkdown())).toContain("***combo***");
    } finally {
      await editor.destroy();
      root.remove();
    }
  });
});
