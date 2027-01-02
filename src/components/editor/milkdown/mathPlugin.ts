import { nodeViewCtx, SchemaReady } from "@milkdown/kit/core";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import { InputRule } from "@milkdown/kit/prose/inputrules";
import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView, NodeView, NodeViewConstructor } from "@milkdown/kit/prose/view";
import { $inputRule, $node } from "@milkdown/kit/utils";
import { translate } from "@/i18n";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  BLOCK_COPY_EVENT,
  BLOCK_DELETE_EVENT,
  createBlockCopyButton,
  deleteBlockNode,
  exitBlockNode,
  setCopyButtonState,
} from "./blockNodeUtils";
import { ENTER_INLINE_MATH_EVENT } from "./inlineRevealPlugin";
import { renderMathToHtml } from "./katexLoader";
import { isLikelyCurrencyProse, isSafeInlineMathExpression, remarkMathPlugin } from "./mathSyntax";

export { isLikelyCurrencyProse, isSafeInlineMathExpression, remarkMathPlugin };

export const mathInlineSchema = $node("math_inline", () => ({
  group: "inline",
  inline: true,
  atom: true,
  attrs: {
    value: { default: "" },
  },
  parseDOM: [
    {
      tag: 'span[data-type="math_inline"]',
      getAttrs: (dom) => ({
        value: dom instanceof HTMLElement ? (dom.dataset.value ?? dom.textContent ?? "") : "",
      }),
    },
  ],
  toDOM: (node) => [
    "span",
    {
      "data-type": "math_inline",
      "data-value": String(node.attrs.value ?? ""),
    },
    `$${String(node.attrs.value ?? "")}$`,
  ],
  parseMarkdown: {
    match: (node) => node.type === "inlineMath",
    runner: (state, node, type) => {
      const value = typeof node.value === "string" ? node.value : "";
      state.addNode(type, { value });
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "math_inline",
    runner: (state, node) => {
      state.addNode("inlineMath", undefined, String(node.attrs.value ?? ""));
    },
  },
}));

export const mathBlockSchema = $node("math_block", () => ({
  content: "text*",
  marks: "",
  group: "block",
  code: true,
  defining: true,
  isolating: true,
  parseDOM: [
    {
      tag: 'div[data-type="math_block"]',
      preserveWhitespace: "full" as const,
    },
  ],
  toDOM: () => ["div", { "data-type": "math_block" }, 0],
  parseMarkdown: {
    match: (node) => node.type === "math",
    runner: (state, node, type) => {
      state.openNode(type);
      const value = typeof node.value === "string" ? node.value : "";
      if (value.length > 0) {
        state.addText(value);
      }
      state.closeNode();
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === "math_block",
    runner: (state, node) => {
      state.addNode("math", undefined, node.textContent);
    },
  },
}));

export const mathInlineInputRule = $inputRule((ctx) => {
  const type = mathInlineSchema.type(ctx);
  return new InputRule(/(?<!\\)\$([^$\n]+)\$$/, (state, match, start, end) => {
    const rawExpr = match[1] ?? "";
    if (!isSafeInlineMathExpression(rawExpr)) return null;
    return state.tr.replaceWith(start, end, type.create({ value: rawExpr }));
  });
});

export const mathBlockInputRule = $inputRule((ctx) => {
  const type = mathBlockSchema.type(ctx);
  return new InputRule(/^\$\$\s$/, (state, _match, start, end) => {
    const $start = state.doc.resolve(start);
    if (!$start.node(-1).canReplaceWith($start.index(-1), $start.indexAfter(-1), type)) {
      return null;
    }
    return state.tr.delete(start, end).setBlockType(start, start, type);
  });
});

const mathViewsPlugin: MilkdownPlugin = (ctx) => async () => {
  await ctx.wait(SchemaReady);

  const inlineView: NodeViewConstructor = (
    initialNode: ProseMirrorNode,
    view: EditorView,
    getPos: () => number | undefined,
  ): NodeView => {
    let currentNode = initialNode;
    let editing = false;

    const wrapper = document.createElement("span");
    wrapper.className = "taut-math-inline";
    wrapper.dataset.type = "math_inline";
    wrapper.contentEditable = "false";
    wrapper.setAttribute("spellcheck", "false");

    const preview = document.createElement("span");
    preview.className = "taut-math-inline-preview";

    const editBox = document.createElement("span");
    editBox.className = "taut-math-inline-editor";
    editBox.style.display = "none";

    const openDollar = document.createElement("span");
    openDollar.className = "taut-math-inline-delim taut-no-print";
    openDollar.textContent = "$";

    const input = document.createElement("input");
    input.type = "text";
    input.spellcheck = false;
    input.className = "taut-math-inline-input";

    const closeDollar = document.createElement("span");
    closeDollar.className = "taut-math-inline-delim taut-no-print";
    closeDollar.textContent = "$";

    editBox.appendChild(openDollar);
    editBox.appendChild(input);
    editBox.appendChild(closeDollar);

    wrapper.appendChild(preview);
    wrapper.appendChild(editBox);

    let renderToken = 0;

    const syncInputSize = () => {
      const len = Math.max(4, Math.min(48, input.value.length + 1));
      input.style.width = `${len}ch`;
    };

    const renderPreview = (expr: string) => {
      wrapper.dataset.value = expr;
      const myToken = ++renderToken;
      if (!expr.trim()) {
        preview.textContent = "$...$";
        return;
      }
      preview.textContent = expr;
      void renderMathToHtml(expr, false).then((html) => {
        if (myToken === renderToken) {
          preview.innerHTML = html;
        }
      });
    };

    const exitToEditorAt = (edge: "before" | "after") => {
      const pos = getPos();
      if (typeof pos === "number") {
        const target = edge === "before" ? pos : pos + currentNode.nodeSize;
        const safePos = Math.max(0, Math.min(target, view.state.doc.content.size));
        view.dispatch(
          view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(safePos))),
        );
      }
      view.focus();
    };

    const enterEdit = (edge: "select" | "start" | "end") => {
      if (editing) return;
      editing = true;
      input.value = String(currentNode.attrs.value ?? "");
      syncInputSize();
      preview.style.display = "none";
      editBox.style.display = "inline-flex";
      input.focus();
      if (edge === "select") {
        input.select();
      } else if (edge === "start") {
        input.setSelectionRange(0, 0);
      } else {
        const end = input.value.length;
        input.setSelectionRange(end, end);
      }
    };

    const cancelEdit = (exitEdge?: "before" | "after") => {
      if (!editing) return;
      editing = false;
      input.value = String(currentNode.attrs.value ?? "");
      editBox.style.display = "none";
      preview.style.display = "";
      if (exitEdge) {
        exitToEditorAt(exitEdge);
      }
    };

    const commitEdit = (exitEdge?: "before" | "after") => {
      if (!editing) return;
      editing = false;
      const nextVal = input.value;
      editBox.style.display = "none";
      preview.style.display = "";

      const pos = getPos();
      if (typeof pos === "number") {
        if (nextVal.trim().length === 0) {
          // Delete empty inline math nodes instead of serializing broken empty `$$`.
          view.dispatch(view.state.tr.delete(pos, pos + currentNode.nodeSize));
          if (exitEdge) {
            view.focus();
          }
          return;
        }
        if (nextVal !== String(currentNode.attrs.value ?? "")) {
          view.dispatch(
            view.state.tr.setNodeMarkup(pos, undefined, {
              ...currentNode.attrs,
              value: nextVal,
            }),
          );
        }
      }
      if (exitEdge) {
        exitToEditorAt(exitEdge);
      }
    };

    preview.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      enterEdit("select");
    });

    wrapper.addEventListener(ENTER_INLINE_MATH_EVENT, (e) => {
      const edge = (e as CustomEvent<{ edge?: "start" | "end" }>).detail?.edge ?? "start";
      enterEdit(edge);
    });

    input.addEventListener("input", syncInputSize);
    input.addEventListener("blur", () => commitEdit());
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commitEdit("after");
      } else if (e.key === "Escape") {
        e.preventDefault();
        cancelEdit("after");
      } else if (
        e.key === "ArrowLeft" &&
        !e.shiftKey &&
        input.selectionStart === 0 &&
        input.selectionEnd === 0
      ) {
        e.preventDefault();
        commitEdit("before");
      } else if (
        e.key === "ArrowRight" &&
        !e.shiftKey &&
        input.selectionStart === input.value.length &&
        input.selectionEnd === input.value.length
      ) {
        e.preventDefault();
        commitEdit("after");
      } else if (e.key === "Backspace" && input.value.length === 0) {
        e.preventDefault();
        editing = false;
        editBox.style.display = "none";
        preview.style.display = "";
        const pos = getPos();
        if (typeof pos === "number") {
          view.dispatch(view.state.tr.delete(pos, pos + currentNode.nodeSize));
          view.focus();
        }
      }
    });

    renderPreview(String(initialNode.attrs.value ?? ""));

    return {
      dom: wrapper,
      update(updatedNode) {
        if (updatedNode.type.name !== "math_inline") return false;
        currentNode = updatedNode;
        if (!editing) {
          renderPreview(String(updatedNode.attrs.value ?? ""));
        }
        return true;
      },
      stopEvent: () => editing,
      ignoreMutation: () => true,
    };
  };

  const blockView: NodeViewConstructor = (
    initialNode: ProseMirrorNode,
    view: EditorView,
    getPos: () => number | undefined,
  ): NodeView => {
    let currentNode = initialNode;
    const startedEmpty = initialNode.textContent.trim().length === 0;
    let editing = startedEmpty;
    let destroyed = false;
    let renderToken = 0;
    let copiedFeedbackActive = false;
    let copyResetTimer: number | null = null;
    let focusRafId: number | null = null;
    let userLeftTextarea = false;

    const tr = (key: Parameters<typeof translate>[1]) =>
      translate(useSettingsStore.getState().locale, key);

    const wrapper = document.createElement("div");
    wrapper.className = "taut-math-block";
    wrapper.dataset.type = "math_block";
    wrapper.dataset.editing = String(editing);
    wrapper.dataset.copied = "false";
    wrapper.contentEditable = "false";
    wrapper.setAttribute("spellcheck", "false");

    // Floating borderless hover/editing controls (Edit/Preview + Copy)
    const header = document.createElement("div");
    header.className = "taut-math-block-header taut-no-print";

    const badge = document.createElement("span");
    badge.className = "taut-math-block-badge";
    badge.textContent = "LaTeX";

    const actions = document.createElement("div");
    actions.className = "taut-code-block-actions";

    const toggleEditBtn = document.createElement("button");
    toggleEditBtn.type = "button";
    toggleEditBtn.className = "taut-code-block-pill";
    toggleEditBtn.addEventListener("mousedown", (e) => e.preventDefault());

    const deleteSelf = () => {
      if (destroyed) return;
      const pos = getPos();
      if (typeof pos === "number") {
        deleteBlockNode(view, pos, currentNode.nodeSize);
      }
    };

    const copySelf = () => {
      void navigator.clipboard?.writeText(currentNode.textContent).then(() => {
        if (destroyed) return;
        copiedFeedbackActive = true;
        wrapper.dataset.copied = "true";
        syncLabels();
        if (copyResetTimer !== null) {
          window.clearTimeout(copyResetTimer);
        }
        copyResetTimer = window.setTimeout(() => {
          copyResetTimer = null;
          if (!destroyed) {
            copiedFeedbackActive = false;
            wrapper.dataset.copied = "false";
            syncLabels();
          }
        }, 1400);
      });
    };

    const copyBtn = createBlockCopyButton(tr("block.copy"), copySelf);

    actions.appendChild(toggleEditBtn);
    actions.appendChild(copyBtn);
    header.appendChild(badge);
    header.appendChild(actions);

    const editorPanel = document.createElement("div");
    editorPanel.className = "taut-math-block-editor";

    const textarea = document.createElement("textarea");
    textarea.className = "taut-math-block-textarea";
    textarea.spellcheck = false;
    textarea.rows = 3;
    textarea.placeholder = "E = mc^2";
    textarea.value = initialNode.textContent;
    editorPanel.appendChild(textarea);

    const preview = document.createElement("div");
    preview.className = "taut-math-block-preview";

    wrapper.appendChild(header);
    wrapper.appendChild(editorPanel);
    wrapper.appendChild(preview);

    const syncLabels = () => {
      toggleEditBtn.textContent = editing ? tr("block.preview") : tr("block.edit");
      setCopyButtonState(copyBtn, copiedFeedbackActive, tr("block.copy"), tr("block.copied"));
    };

    const syncVisibility = () => {
      wrapper.dataset.editing = String(editing);
      editorPanel.style.display = editing ? "block" : "none";
      syncLabels();
    };

    const renderPreview = (expr: string) => {
      const myToken = ++renderToken;
      if (!expr.trim()) {
        preview.textContent = "$$ ... $$";
        return;
      }
      preview.textContent = expr;
      void renderMathToHtml(expr, true).then((html) => {
        if (!destroyed && myToken === renderToken) {
          preview.innerHTML = html;
        }
      });
    };

    const commitTextToDoc = (nextText: string) => {
      const pos = getPos();
      if (typeof pos !== "number") return;
      if (nextText === currentNode.textContent) return;

      const from = pos + 1;
      const to = pos + currentNode.nodeSize - 1;
      const trDoc = view.state.tr;
      if (nextText.length > 0) {
        trDoc.replaceWith(from, to, view.state.schema.text(nextText));
      } else {
        trDoc.delete(from, to);
      }
      view.dispatch(trDoc);
    };

    toggleEditBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      editing = !editing;
      syncVisibility();
      if (editing) {
        textarea.value = currentNode.textContent;
        textarea.rows = Math.max(2, Math.min(12, textarea.value.split("\n").length));
        textarea.focus();
      } else {
        view.focus();
      }
    });

    textarea.addEventListener("input", () => {
      const val = textarea.value;
      textarea.rows = Math.max(2, Math.min(12, val.split("\n").length));
      renderPreview(val);
      commitTextToDoc(val);
    });

    textarea.addEventListener("blur", () => {
      userLeftTextarea = true;
      if (focusRafId !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(focusRafId);
        focusRafId = null;
      }
      if (textarea.value.trim().length > 0) {
        editing = false;
        syncVisibility();
      }
    });

    textarea.addEventListener("keydown", (e) => {
      if (e.isComposing) return;

      const exitMathBlock = (direction: "before" | "after") => {
        userLeftTextarea = true;
        if (focusRafId !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(focusRafId);
          focusRafId = null;
        }
        if (textarea.value.trim().length > 0) {
          editing = false;
          syncVisibility();
        }
        const pos = getPos();
        if (typeof pos === "number") {
          exitBlockNode(view, pos, currentNode.nodeSize, direction);
        } else {
          view.focus();
        }
      };

      if (e.key === "Escape") {
        e.preventDefault();
        userLeftTextarea = true;
        if (focusRafId !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(focusRafId);
          focusRafId = null;
        }
        editing = false;
        syncVisibility();
        view.focus();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        exitMathBlock("after");
        return;
      }

      if (
        e.key === "ArrowDown" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        textarea.selectionStart === textarea.selectionEnd &&
        !textarea.value.slice(textarea.selectionEnd).includes("\n")
      ) {
        e.preventDefault();
        e.stopPropagation();
        exitMathBlock("after");
        return;
      }

      if (
        e.key === "ArrowUp" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        textarea.selectionStart === textarea.selectionEnd &&
        !textarea.value.slice(0, textarea.selectionStart).includes("\n")
      ) {
        e.preventDefault();
        e.stopPropagation();
        exitMathBlock("before");
        return;
      }

      // Empty-block Backspace escape so users can immediately remove an empty math block.
      if (
        e.key === "Backspace" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.shiftKey &&
        textarea.value.length === 0
      ) {
        e.preventDefault();
        e.stopPropagation();
        deleteSelf();
      }
    });

    preview.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      editing = true;
      syncVisibility();
      textarea.value = currentNode.textContent;
      textarea.rows = Math.max(2, Math.min(12, textarea.value.split("\n").length));
      textarea.focus();
    });

    wrapper.addEventListener(BLOCK_DELETE_EVENT, deleteSelf);
    wrapper.addEventListener(BLOCK_COPY_EVENT, copySelf);

    const unsubLocale = useSettingsStore.subscribe((state, prev) => {
      if (!destroyed && state.locale !== prev.locale) {
        syncLabels();
      }
    });

    syncVisibility();
    renderPreview(initialNode.textContent);

    if (startedEmpty) {
      const focusTextarea = () => {
        if (!destroyed && editing && !userLeftTextarea && document.contains(textarea)) {
          textarea.focus();
        }
      };
      queueMicrotask(focusTextarea);
      if (typeof requestAnimationFrame === "function") {
        focusRafId = requestAnimationFrame(() => {
          focusRafId = null;
          if (!userLeftTextarea && document.activeElement !== textarea) {
            focusTextarea();
          }
        });
      }
    }

    return {
      dom: wrapper,
      update(updatedNode) {
        if (updatedNode.type.name !== "math_block") return false;
        currentNode = updatedNode;
        if (document.activeElement !== textarea) {
          textarea.value = updatedNode.textContent;
        }
        renderPreview(updatedNode.textContent);
        return true;
      },
      destroy() {
        destroyed = true;
        if (copyResetTimer !== null) {
          window.clearTimeout(copyResetTimer);
          copyResetTimer = null;
        }
        if (focusRafId !== null && typeof cancelAnimationFrame === "function") {
          cancelAnimationFrame(focusRafId);
          focusRafId = null;
        }
        unsubLocale();
      },
      stopEvent: () => true,
      ignoreMutation: () => true,
    };
  };

  const inlineEntry: [string, NodeViewConstructor] = ["math_inline", inlineView];
  const blockEntry: [string, NodeViewConstructor] = ["math_block", blockView];

  ctx.update(nodeViewCtx, (prev) => [
    ...prev.filter(([id]) => id !== "math_inline" && id !== "math_block"),
    inlineEntry,
    blockEntry,
  ]);
};

export const mathPlugins: MilkdownPlugin[] = [
  remarkMathPlugin.options,
  remarkMathPlugin.plugin,
  mathInlineSchema,
  mathBlockSchema,
  mathInlineInputRule,
  mathBlockInputRule,
  mathViewsPlugin,
];
