// @vitest-environment jsdom
import { editorViewCtx } from "@milkdown/kit/core";
import { undo } from "@milkdown/kit/prose/history";
import { Slice } from "@milkdown/kit/prose/model";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { getMarkdown } from "@milkdown/kit/utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tryHandleAutoPairInput } from "@/components/editor/milkdown/autoPairPlugin";
import { createEmbeddedCodeMirror } from "@/components/editor/milkdown/cmCodeBlockLoader";
import { MAX_CONCURRENT_CM_INSTANCES } from "@/components/editor/milkdown/codeBlockView";
import {
  createMilkdownEditor,
  roundtripMarkdown,
} from "@/components/editor/milkdown/createMilkdownEditor";
import { undoLastInputRule } from "@/components/editor/milkdown/ergonomicsPlugin";
import { findActiveInlineMarkSpans } from "@/components/editor/milkdown/inlineRevealPlugin";
import {
  isPlainStyledHtmlWrapper,
  parseHtmlTableRichGrid,
} from "@/components/editor/milkdown/smartPastePlugin";
import { buildProseMirrorTableFromGrid } from "@/components/editor/milkdown/tableUtils";
import { useSettingsStore } from "@/stores/settingsStore";

async function mountTestEditor(markdown: string) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const editor = await createMilkdownEditor({
    root: host,
    defaultValue: markdown,
    getAssetToken: () => null,
    getPlatform: () => "windows",
  });
  return {
    host,
    editor,
    view: editor.ctx.get(editorViewCtx),
    async unmount() {
      await editor.destroy();
      host.remove();
    },
  };
}

function typeCharsThroughProseMirror(view: EditorView, text: string): void {
  for (const ch of text) {
    const { from, to } = view.state.selection;
    const handled = view.someProp("handleTextInput", (fn) =>
      fn(view, from, to, ch, () => view.state.tr.insertText(ch, from, to)),
    );
    if (!handled) {
      view.dispatch(view.state.tr.insertText(ch, from, to));
    }
  }
}

function dispatchKeyDown(view: EditorView, key: string, init: KeyboardEventInit = {}): boolean {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  return Boolean(view.someProp("handleKeyDown", (fn) => fn(view, event)));
}

describe("Writing Kernel Parity Suite (Modules 2.1 - 2.6)", () => {
  beforeEach(async () => {
    await useSettingsStore.getState().setAutoPairSymbols(true);
    await useSettingsStore.getState().setInlineSyntaxReveal(true);
  });

  afterEach(async () => {
    await useSettingsStore.getState().setAutoPairSymbols(true);
    await useSettingsStore.getState().setInlineSyntaxReveal(true);
    vi.unstubAllGlobals();
  });

  describe("2.1 CJK fullwidth punctuation emphasis parse & serialize closed-loop", () => {
    it("roundtrips CJK punctuation adjacent to bold/italic with zero HTML entity escapes and zero false positives", async () => {
      const sample = [
        "测试**「引号」**文本",
        "",
        "测试**（说明）**后文",
        "",
        "参考*《书名》*一节",
        "",
        "# 标题**「重点」**说明",
        "",
        "- 列表**（项）**内容",
        "",
        "| 列1 | 列2 |",
        "| --- | --- |",
        "| 表格**「值」**单元格 | 正常 |",
        "",
        "保留标识符 foo_bar_baz、算式 2 * 3 * 4、孤立星号 a*b 与行内代码 `&#x8BD5;**「a」**`。",
      ].join("\n");

      const first = await roundtripMarkdown(sample);
      expect(first.markdown.replace(/`[^`]+`/g, "")).not.toContain("&#x");
      expect(first.markdown).toContain("测试**「引号」**文本");
      expect(first.markdown).toContain("测试**（说明）**后文");
      expect(first.markdown).toContain("参考*《书名》*一节");
      expect(first.markdown).toContain("# 标题**「重点」**说明");
      expect(first.markdown).toContain("- 列表**（项）**内容");
      expect(first.markdown).toContain("表格**「值」**单元格");

      // Second roundtrip must remain 100% idempotent AND preserve actual ProseMirror marks
      const { editor, view, unmount } = await mountTestEditor(first.markdown);
      try {
        const markedTexts: Array<{ text: string; marks: string[] }> = [];
        view.state.doc.descendants((node) => {
          if (node.isText && node.marks.length > 0 && node.text) {
            markedTexts.push({
              text: node.text,
              marks: node.marks.map((m) => m.type.name),
            });
          }
        });

        expect(markedTexts).toContainEqual({ text: "「引号」", marks: ["strong"] });
        expect(markedTexts).toContainEqual({ text: "（说明）", marks: ["strong"] });
        expect(markedTexts).toContainEqual({ text: "《书名》", marks: ["emphasis"] });
        expect(markedTexts).toContainEqual({ text: "「重点」", marks: ["strong"] });
        expect(markedTexts).toContainEqual({ text: "（项）", marks: ["strong"] });
        expect(markedTexts).toContainEqual({ text: "「值」", marks: ["strong"] });

        // Zero false positives on snake_case, spaced multiplication, or unpaired asterisk
        expect(markedTexts.some((entry) => entry.text.includes("bar"))).toBe(false);
        expect(markedTexts.some((entry) => entry.text.trim() === "3")).toBe(false);
        expect(markedTexts.some((entry) => entry.text === "a*b")).toBe(false);

        const secondMarkdown = editor.action(getMarkdown());
        expect(secondMarkdown).toBe(first.markdown);
        // Inline code literal entity must stay untouched while prose has zero &#x entities
        expect(secondMarkdown.replace(/`[^`]+`/g, "")).not.toContain("&#x");
        expect(secondMarkdown).toContain("`&#x8BD5;**「a」**`");
      } finally {
        await unmount();
      }
    });
  });

  describe("2.2 Strict double-tilde strikethrough vs single-tilde subscript live InputRules", () => {
    it("renders H~2~O as subscript, x^2^ as superscript, ~~del~~ as strikethrough, and keeps 10 ~ 20 ~ 30 plain", async () => {
      const { editor, view, unmount } = await mountTestEditor("");
      try {
        typeCharsThroughProseMirror(view, "H~2~O x^2^ ~~del~~ 10 ~ 20 ~ 30");

        const marksFound: Array<{ text: string; marks: string[] }> = [];
        view.state.doc.descendants((node) => {
          if (node.isText && node.marks.length > 0 && node.text) {
            marksFound.push({ text: node.text, marks: node.marks.map((m) => m.type.name) });
          }
        });

        expect(marksFound).toContainEqual({ text: "2", marks: ["subscript"] });
        expect(marksFound).toContainEqual({ text: "2", marks: ["superscript"] });
        expect(marksFound).toContainEqual({ text: "del", marks: ["strike_through"] });
        expect(marksFound.some((m) => m.text === "2" && m.marks.includes("strike_through"))).toBe(
          false,
        );
        expect(marksFound.some((m) => m.text.includes("20"))).toBe(false);

        const md = editor.action(getMarkdown()).trim();
        expect(md).toContain("H~2~O");
        expect(md).toContain("x^2^");
        expect(md).toContain("~~del~~");
        expect(md).toContain("10 ~ 20 ~ 30");
      } finally {
        await unmount();
      }
    });
  });

  describe("2.3 Code block & InputRule single-step undo + auto-pair single-closer undo", () => {
    it("reverts ```js + Enter, --- + Enter, and **bold** in one step via undoLastInputRule", async () => {
      const { view, unmount } = await mountTestEditor("");
      try {
        // 1. ```js + Enter -> code_block -> undoLastInputRule -> paragraph ```js (no stray \n)
        typeCharsThroughProseMirror(view, "```js");
        dispatchKeyDown(view, "Enter");
        expect(view.state.doc.firstChild?.type.name).toBe("code_block");
        expect(view.state.doc.firstChild?.attrs.language).toBe("js");

        expect(undoLastInputRule(view.state, view.dispatch)).toBe(true);
        expect(view.state.doc.firstChild?.type.name).toBe("paragraph");
        expect(view.state.doc.firstChild?.textContent).toBe("```js");

        // 2. --- -> hr -> undoLastInputRule -> paragraph ---
        view.dispatch(view.state.tr.delete(1, view.state.doc.content.size - 1));
        typeCharsThroughProseMirror(view, "---");
        expect(view.state.doc.firstChild?.type.name).toBe("hr");

        expect(undoLastInputRule(view.state, view.dispatch)).toBe(true);
        expect(view.state.doc.firstChild?.type.name).toBe("paragraph");
        expect(view.state.doc.firstChild?.textContent).toBe("---");

        // 3. **bold** -> strong mark -> undoLastInputRule -> literal **bold**
        view.dispatch(view.state.tr.delete(1, view.state.doc.content.size - 1));
        typeCharsThroughProseMirror(view, "**bold**");
        expect(view.state.doc.textContent).toBe("bold");
        expect(undoLastInputRule(view.state, view.dispatch)).toBe(true);
        expect(view.state.doc.textContent).toBe("**bold**");
      } finally {
        await unmount();
      }
    });

    it("delegates Mod-z / Mod-y from embedded CodeMirror 6 to outer handlers once CM6 history stack is empty", async () => {
      const parent = document.createElement("div");
      document.body.appendChild(parent);
      const onUndo = vi.fn(() => true);
      const onRedo = vi.fn(() => true);
      const handle = await createEmbeddedCodeMirror({
        parent,
        initialCode: "",
        language: "javascript",
        onChange: () => undefined,
        onUndo,
        onRedo,
      });

      try {
        // Empty CM6 stack -> Ctrl+Z delegates immediately to outer onUndo
        handle.view.contentDOM.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "z",
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
        expect(onUndo).toHaveBeenCalledTimes(1);

        // Type into CM6 -> 1st Ctrl+Z undoes inside CM6, 2nd delegates to outer onUndo
        handle.view.dispatch({ changes: { from: 0, to: 0, insert: "const x = 1;" } });
        expect(handle.view.state.doc.toString()).toBe("const x = 1;");

        handle.view.contentDOM.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "z",
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
        expect(handle.view.state.doc.toString()).toBe("");
        expect(onUndo).toHaveBeenCalledTimes(1);

        handle.view.contentDOM.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "z",
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
        expect(onUndo).toHaveBeenCalledTimes(2);

        // Redo inside CM6 first, then delegate when redo stack is empty
        handle.view.contentDOM.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "y",
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
        expect(handle.view.state.doc.toString()).toBe("const x = 1;");
        expect(onRedo).toHaveBeenCalledTimes(0);

        handle.view.contentDOM.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "y",
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
        expect(onRedo).toHaveBeenCalledTimes(1);
      } finally {
        handle.destroy();
        parent.remove();
      }
    });

    it("undoes only the auto-inserted closing bracket on first Ctrl+Z while keeping the opener", async () => {
      const { view, unmount } = await mountTestEditor("");
      try {
        expect(tryHandleAutoPairInput(view, 1, 1, "(")).toBe(true);
        expect(view.state.doc.textContent).toBe("()");

        undo(view.state, view.dispatch);
        expect(view.state.doc.textContent).toBe("(");

        undo(view.state, view.dispatch);
        expect(view.state.doc.textContent).toBe("");
      } finally {
        await unmount();
      }
    });
  });

  describe("2.4 Inline mark leading/trailing boundary escape, re-entry & closing Backspace unwrap", () => {
    it("escapes & re-enters leading marks via ArrowLeft/ArrowRight at paragraph start", async () => {
      const { editor, view, unmount } = await mountTestEditor("**bold** tail");
      try {
        // Caret at pos 1 (opening edge of **bold**)
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
        expect(findActiveInlineMarkSpans(view.state).map((s) => s.markName)).toContain("strong");

        // ArrowLeft escapes out of leading mark
        expect(dispatchKeyDown(view, "ArrowLeft")).toBe(true);
        expect(view.state.storedMarks).toEqual([]);
        expect(findActiveInlineMarkSpans(view.state)).toEqual([]);

        // ArrowRight steps back into leading mark
        expect(dispatchKeyDown(view, "ArrowRight")).toBe(true);
        expect(findActiveInlineMarkSpans(view.state).map((s) => s.markName)).toContain("strong");

        // Escape again and type "pre " outside bold
        expect(dispatchKeyDown(view, "ArrowLeft")).toBe(true);
        typeCharsThroughProseMirror(view, "pre ");
        expect(editor.action(getMarkdown()).trim()).toBe("pre **bold** tail");
      } finally {
        await unmount();
      }
    });

    it("escapes trailing mark on End, re-enters on ArrowLeft, and unwraps closing boundary on Backspace", async () => {
      const { editor, view, unmount } = await mountTestEditor("hi **bold**");
      try {
        // Mock endOfTextblock("down") in jsdom where layout metrics are unavailable
        vi.spyOn(view, "endOfTextblock").mockReturnValue(true);

        // Place caret inside "bold" (pos 5) and press End -> jumps to end outside strong
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 5)));
        expect(dispatchKeyDown(view, "End")).toBe(true);
        expect(view.state.selection.from).toBe(view.state.doc.content.size - 1);
        expect(view.state.storedMarks).toEqual([]);
        expect(findActiveInlineMarkSpans(view.state)).toEqual([]);

        // ArrowLeft re-enters trailing strong mark
        expect(dispatchKeyDown(view, "ArrowLeft")).toBe(true);
        expect(findActiveInlineMarkSpans(view.state).map((s) => s.markName)).toContain("strong");

        // Inside strong mark, Backspace must NOT unwrap (returns false so normal char delete runs)
        expect(dispatchKeyDown(view, "Backspace")).toBe(false);

        // Press End again to sit outside closing **, then Backspace -> unwraps **bold** to **bold*
        expect(dispatchKeyDown(view, "End")).toBe(true);
        expect(dispatchKeyDown(view, "Backspace")).toBe(true);
        expect(view.state.doc.textContent).toBe("hi **bold*");
        expect(
          view.state.doc.rangeHasMark(
            1,
            view.state.doc.content.size - 1,
            view.state.schema.marks.strong,
          ),
        ).toBe(false);

        // Single Ctrl+Z restores the bold mark intact
        undo(view.state, view.dispatch);
        expect(editor.action(getMarkdown()).trim()).toBe("hi **bold**");

        // Typing directly after End produces plain text outside bold
        expect(dispatchKeyDown(view, "End")).toBe(true);
        typeCharsThroughProseMirror(view, " after");
        expect(editor.action(getMarkdown()).trim()).toBe("hi **bold** after");
      } finally {
        await unmount();
      }
    });

    it("unwraps inline code on closing-edge Backspace into literal backtick prefix", async () => {
      const { view, unmount } = await mountTestEditor("hi `code`");
      try {
        vi.spyOn(view, "endOfTextblock").mockReturnValue(true);
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 5)));
        expect(dispatchKeyDown(view, "End")).toBe(true);
        expect(dispatchKeyDown(view, "Backspace")).toBe(true);
        expect(view.state.doc.textContent).toBe("hi `code");
        expect(
          view.state.doc.rangeHasMark(
            1,
            view.state.doc.content.size - 1,
            view.state.schema.marks.inlineCode,
          ),
        ).toBe(false);
      } finally {
        await unmount();
      }
    });
  });

  describe("2.5 Rich HTML table paste & code-editor styled HTML wrapper detection", () => {
    it("preserves bold, inline code, links, and strips unsafe hrefs inside pasted HTML tables", async () => {
      const html = `
        <table>
          <thead><tr><th>Feature</th><th>Reference</th></tr></thead>
          <tbody>
            <tr>
              <td><strong>BoldCell</strong> and <code>code</code></td>
              <td><a href="https://taut.dev">Taut</a> and <a href="javascript:alert(1)">SafeText</a></td>
            </tr>
          </tbody>
        </table>
      `;

      const richGrid = parseHtmlTableRichGrid(html);
      expect(richGrid).not.toBeNull();
      expect(richGrid?.[1]?.[0]?.html).toContain("<strong>BoldCell</strong>");

      const { editor, view, unmount } = await mountTestEditor("");
      try {
        const tableNode = buildProseMirrorTableFromGrid(view.state.schema, richGrid!);
        expect(tableNode).not.toBeNull();
        view.dispatch(view.state.tr.replaceSelectionWith(tableNode!));

        const md = editor.action(getMarkdown());
        expect(md).toContain("**BoldCell** and `code`");
        expect(md).toContain("[Taut](https://taut.dev)");
        expect(md).toContain("SafeText");
        expect(md).not.toContain("javascript:");
      } finally {
        await unmount();
      }
    });

    it("detects VS Code / terminal plain-styled HTML wrappers and parses Markdown cleanly", async () => {
      const vscodeHtml = `<meta charset='utf-8'><div style="color: #d4d4d4; background-color: #1e1e1e; font-family: Consolas, monospace;"><div><span style="color:#569cd6">## Heading</span></div><br><div><span>- **Bold** and \`code\`</span></div><div><span>- Second item</span></div></div>`;
      const genuineRichHtml = `<h2>Heading</h2><p><strong>Bold</strong> paragraph</p>`;

      expect(isPlainStyledHtmlWrapper(vscodeHtml)).toBe(true);
      expect(isPlainStyledHtmlWrapper(genuineRichHtml)).toBe(false);

      const plainMd = "## Heading\n\n- **Bold** and `code`\n- Second item";
      const { editor, view, unmount } = await mountTestEditor("");
      try {
        const pasteEvent = new Event("paste", {
          bubbles: true,
          cancelable: true,
        }) as ClipboardEvent;
        Object.defineProperty(pasteEvent, "clipboardData", {
          value: {
            files: [],
            getData: (type: string) => {
              if (type === "text/plain") return plainMd;
              if (type === "text/html") return vscodeHtml;
              return "";
            },
          },
        });

        const handled = view.someProp("handlePaste", (fn) =>
          fn(view, pasteEvent, Slice.empty, false),
        );
        expect(handled).toBe(true);

        const md = editor.action(getMarkdown());
        expect(md).toContain("## Heading");
        expect(md).toContain("- **Bold** and `code`");
        expect(md).toContain("- Second item");
        expect(md).not.toContain("\\##");
        expect(md).not.toContain("\\*\\*");
      } finally {
        await unmount();
      }
    });
  });

  describe("2.6 Viewport lazy-mounting & offscreen dehydration of heavy code blocks", () => {
    it("defers CM6 mounting until intersection and caps concurrent instances at MAX_CONCURRENT_CM_INSTANCES", async () => {
      const observersByTarget = new Map<
        Element,
        Array<{ cb: IntersectionObserverCallback; observer: IntersectionObserver }>
      >();

      class MockIntersectionObserver implements IntersectionObserver {
        readonly root = null;
        readonly rootMargin = "350px 0px";
        readonly thresholds = [0];
        private readonly cb: IntersectionObserverCallback;
        constructor(cb: IntersectionObserverCallback) {
          this.cb = cb;
        }
        observe(el: Element) {
          const list = observersByTarget.get(el) ?? [];
          list.push({ cb: this.cb, observer: this });
          observersByTarget.set(el, list);
        }
        unobserve(el: Element) {
          const list = observersByTarget.get(el);
          if (!list) return;
          observersByTarget.set(
            el,
            list.filter((entry) => entry.observer !== this),
          );
        }
        disconnect() {
          for (const [el, list] of observersByTarget.entries()) {
            observersByTarget.set(
              el,
              list.filter((entry) => entry.observer !== this),
            );
          }
        }
        takeRecords(): IntersectionObserverEntry[] {
          return [];
        }
      }

      vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);

      const blockCount = MAX_CONCURRENT_CM_INSTANCES + 8;
      const markdown = Array.from(
        { length: blockCount },
        (_, idx) => `\`\`\`ts\nconst block_${idx} = ${idx};\n\`\`\``,
      ).join("\n\n");

      const { host, unmount } = await mountTestEditor(markdown);
      try {
        const blocks = Array.from(host.querySelectorAll<HTMLElement>(".taut-code-block"));
        expect(blocks.length).toBe(blockCount);

        // Before intersection fires, zero CodeMirror editors should be mounted eagerly
        expect(host.querySelectorAll(".cm-editor").length).toBe(0);
        expect(host.querySelectorAll(".taut-code-block-fallback").length).toBe(blockCount);

        // Simulate scrolling through blocks by dispatching IO entries to each element's observer
        const triggerIO = (entries: Array<{ target: Element; isIntersecting: boolean }>) => {
          const byObserver = new Map<
            IntersectionObserver,
            { cb: IntersectionObserverCallback; list: IntersectionObserverEntry[] }
          >();
          for (const e of entries) {
            const registered = observersByTarget.get(e.target) ?? [];
            for (const { cb, observer } of registered) {
              const bucket = byObserver.get(observer) ?? { cb, list: [] };
              bucket.list.push({
                target: e.target,
                isIntersecting: e.isIntersecting,
                boundingClientRect: {
                  x: 0,
                  y: e.isIntersecting ? 100 : -3000,
                  width: 600,
                  height: 96,
                  top: e.isIntersecting ? 100 : -3000,
                  left: 0,
                  right: 600,
                  bottom: e.isIntersecting ? 196 : -2904,
                  toJSON: () => ({}),
                } as DOMRectReadOnly,
                intersectionRatio: e.isIntersecting ? 1 : 0,
                intersectionRect: {} as DOMRectReadOnly,
                rootBounds: null,
                time: Date.now(),
              } as IntersectionObserverEntry);
              byObserver.set(observer, bucket);
            }
          }
          for (const [observer, { cb, list }] of byObserver.entries()) {
            cb(list, observer);
          }
        };

        // First wave enters viewport (first 12 blocks)
        triggerIO(blocks.slice(0, 12).map((target) => ({ target, isIntersecting: true })));
        await vi.waitFor(() => {
          expect(host.querySelectorAll(".cm-editor").length).toBe(12);
        });

        // First 12 scroll far offscreen while next 12 enter viewport
        blocks.slice(0, 12).forEach((el, idx) => {
          const top = -4000 - idx * 200;
          vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
            x: 0,
            y: top,
            width: 600,
            height: 96,
            top,
            left: 0,
            right: 600,
            bottom: top + 96,
            toJSON: () => ({}),
          } as DOMRect);
        });
        triggerIO([
          ...blocks.slice(0, 12).map((target) => ({ target, isIntersecting: false })),
          ...blocks.slice(12, 24).map((target) => ({ target, isIntersecting: true })),
        ]);

        await vi.waitFor(() => {
          // Wait until newly visible blocks (12..23) finish async CM6 mount
          expect(blocks[23]?.querySelector(".cm-editor")).not.toBeNull();
          // Remaining active CM6 instances must be capped <= MAX_CONCURRENT_CM_INSTANCES
          const mounted = host.querySelectorAll(".cm-editor").length;
          expect(mounted).toBeGreaterThanOrEqual(12);
          expect(mounted).toBeLessThanOrEqual(MAX_CONCURRENT_CM_INSTANCES);
        });

        // Farthest offscreen block (blocks[11] at -6200px) must be dehydrated back to fallback <pre>
        const dehydratedFallback = blocks[11]?.querySelector(".taut-code-block-fallback");
        expect(blocks[11]?.querySelector(".cm-editor")).toBeNull();
        expect(dehydratedFallback?.textContent).toBe("const block_11 = 11;");
      } finally {
        await unmount();
      }
    });
  });
});
