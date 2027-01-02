// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { EditorView as CmEditorView } from "@codemirror/view";
import { editorViewCtx } from "@milkdown/kit/core";
import { undo } from "@milkdown/kit/prose/history";
import { TextSelection } from "@milkdown/kit/prose/state";
import { getMarkdown } from "@milkdown/kit/utils";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createMilkdownEditor } from "@/components/editor/milkdown/createMilkdownEditor";
import { executeWysiwygCommand } from "@/components/editor/milkdown/executeWysiwygCommand";
import { executeSourceCommand } from "@/components/editor/source-commands";

beforeAll(() => {
  if (typeof Range !== "undefined") {
    if (!Range.prototype.getClientRects) {
      Range.prototype.getClientRects = () =>
        ({
          length: 0,
          item: () => null,
          [Symbol.iterator]: function* () {},
        }) as unknown as DOMRectList;
    }
    if (!Range.prototype.getBoundingClientRect) {
      Range.prototype.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
    }
  }
});

async function mountEditor(
  markdown: string,
  onSaveImage?: (bytes: number[], ext: string, alt: string) => Promise<string | null>,
) {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const editor = await createMilkdownEditor({
    root,
    defaultValue: markdown,
    getAssetToken: () => "tok-test",
    getPlatform: () => "web",
    onSaveImage,
  });
  const view = editor.ctx.get(editorViewCtx);
  return {
    root,
    editor,
    view,
    async dispose() {
      await editor.destroy();
      root.remove();
    },
  };
}

describe("Inline image placeholder & local file picker", () => {
  it("renders inline placeholder on interactive format.image, commits URL on Enter, and supports single-step undo", async () => {
    const { root, editor, view, dispose } = await mountEditor("Intro ");
    try {
      const endPos = view.state.doc.content.size - 1;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, endPos)));
      const res = await executeWysiwygCommand(editor, "format.image");
      expect(res.handled).toBe(true);

      const placeholder = root.querySelector<HTMLElement>(
        '[data-testid="inline-image-placeholder"]',
      );
      const srcInput = root.querySelector<HTMLInputElement>(
        '[data-testid="inline-image-src-input"]',
      );
      const altInput = root.querySelector<HTMLInputElement>(
        '[data-testid="inline-image-alt-input"]',
      );
      const browseBtn = root.querySelector<HTMLButtonElement>(
        '[data-testid="inline-image-browse-btn"]',
      );

      expect(placeholder).toBeTruthy();
      expect(srcInput).toBeTruthy();
      expect(altInput).toBeTruthy();
      expect(browseBtn).toBeTruthy();
      expect(document.activeElement).toBe(srcInput);

      // Wait past ProseMirror history's default 500ms newGroupDelay to verify true single-step undo
      await new Promise((resolve) => setTimeout(resolve, 600));

      altInput!.value = "Demo Logo";
      srcInput!.value = "https://example.com/logo.png";
      srcInput!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
      );

      expect(root.querySelector('[data-testid="inline-image-placeholder"]')).toBeNull();
      const img = root.querySelector<HTMLImageElement>("img.taut-image");
      expect(img).toBeTruthy();
      expect(img?.dataset.rawSrc).toBe("https://example.com/logo.png");
      expect(img?.alt).toBe("Demo Logo");
      expect(editor.action(getMarkdown())).toContain("![Demo Logo](https://example.com/logo.png)");

      // Single-step undo reverts directly back to pre-placeholder text (NOT an empty placeholder)
      expect(undo(view.state, view.dispatch)).toBe(true);
      expect(root.querySelector('[data-testid="inline-image-placeholder"]')).toBeNull();
      expect(editor.action(getMarkdown())).not.toContain("https://example.com/logo.png");
      expect(editor.action(getMarkdown())).not.toContain("![]()");
    } finally {
      await dispose();
    }
  });

  it("never steals focus from an external input (Find bar / QuickOpen) even when focus leaves before the next animation frame", async () => {
    const { root, editor, view, dispose } = await mountEditor("Intro ");
    const externalInput = document.createElement("input");
    document.body.appendChild(externalInput);
    const pendingRafs = new Map<number, FrameRequestCallback>();
    let nextRafId = 1;
    const rafSpy = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      const id = nextRafId++;
      pendingRafs.set(id, cb);
      return id;
    });
    const cafSpy = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      pendingRafs.delete(id);
    });
    try {
      const endPos = view.state.doc.content.size - 1;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, endPos)));
      await executeWysiwygCommand(editor, "format.image");

      const placeholder = root.querySelector<HTMLElement>(
        '[data-testid="inline-image-placeholder"]',
      );
      const srcInput = root.querySelector<HTMLInputElement>(
        '[data-testid="inline-image-src-input"]',
      );
      expect(placeholder).toBeTruthy();
      expect(document.activeElement).toBe(srcInput);
      expect(pendingRafs.size).toBeGreaterThan(0);

      // Focus moves intentionally to an external input (e.g. Ctrl+F within <16ms before rAF fires)
      externalInput.focus();
      placeholder!.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));

      // Pending focusRafId must be cancelled immediately so the next frame cannot pull focus back
      expect(cafSpy).toHaveBeenCalled();
      expect(pendingRafs.size).toBe(0);
      for (const cb of [...pendingRafs.values()]) {
        cb(performance.now());
      }

      await vi.waitFor(() => {
        expect(root.querySelector('[data-testid="inline-image-placeholder"]')).toBeNull();
      });
      expect(document.activeElement).toBe(externalInput);
    } finally {
      rafSpy.mockRestore();
      cafSpy.mockRestore();
      externalInput.remove();
      await dispose();
    }
  });

  it("triggers inline image placeholder when typing ![]() or ![alt]() directly in WYSIWYG (with or without auto-paired ')')", async () => {
    const { root, view, dispose } = await mountEditor("");
    try {
      // Insert raw plain text simulating auto-paired `![Diagram]()` with caret before closing `)`
      view.dispatch(view.state.tr.insertText("![Diagram]()", 1));
      const beforeClosePos = 1 + "![Diagram](".length;
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, beforeClosePos)),
      );
      const handled = view.someProp("handleTextInput", (f) =>
        f(view, beforeClosePos, beforeClosePos, ")", () => view.state.tr),
      );
      expect(handled).toBe(true);
      const placeholder = root.querySelector<HTMLElement>(
        '[data-testid="inline-image-placeholder"]',
      );
      const altInput = root.querySelector<HTMLInputElement>(
        '[data-testid="inline-image-alt-input"]',
      );
      expect(placeholder).toBeTruthy();
      expect(altInput?.value).toBe("Diagram");
    } finally {
      await dispose();
    }
  });

  it("prefills selected text as alt, restores it on Escape, and deletes empty placeholder on Backspace", async () => {
    const { root, editor, view, dispose } = await mountEditor("System Architecture");
    try {
      // Select "System Architecture"
      view.dispatch(
        view.state.tr.setSelection(
          TextSelection.create(view.state.doc, 1, 1 + "System Architecture".length),
        ),
      );
      await executeWysiwygCommand(editor, "format.image");

      const altInput = root.querySelector<HTMLInputElement>(
        '[data-testid="inline-image-alt-input"]',
      );
      const srcInput = root.querySelector<HTMLInputElement>(
        '[data-testid="inline-image-src-input"]',
      );
      expect(altInput?.value).toBe("System Architecture");
      expect(srcInput).toBeTruthy();

      // Escape cancels placeholder and restores original selected text
      srcInput!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      expect(root.querySelector('[data-testid="inline-image-placeholder"]')).toBeNull();
      expect(editor.action(getMarkdown()).trim()).toBe("System Architecture");

      // Empty insertion + Backspace deletes placeholder cleanly without orphan `![]()`
      const endPos = view.state.doc.content.size - 1;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, endPos)));
      await executeWysiwygCommand(editor, "format.image");
      const freshSrc = root.querySelector<HTMLInputElement>(
        '[data-testid="inline-image-src-input"]',
      );
      expect(freshSrc).toBeTruthy();
      freshSrc!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }),
      );
      expect(root.querySelector('[data-testid="inline-image-placeholder"]')).toBeNull();
      expect(editor.action(getMarkdown())).not.toContain("![]()");
    } finally {
      await dispose();
    }
  });

  it("does not steal focus when passively loading a document containing ![](), and imports local files via onSaveImage", async () => {
    const onSaveImage = vi.fn().mockResolvedValue("./assets/diagram.png");
    const { root, editor, dispose } = await mountEditor("Existing ![]() line", onSaveImage);
    try {
      const placeholder = root.querySelector<HTMLElement>(
        '[data-testid="inline-image-placeholder"]',
      );
      const srcInput = root.querySelector<HTMLInputElement>(
        '[data-testid="inline-image-src-input"]',
      );
      expect(placeholder).toBeTruthy();
      // Passive document load must never hijack focus
      expect(document.activeElement).not.toBe(srcInput);

      // Simulate selecting a local PNG via the hidden file input
      const fileInput = root.querySelector<HTMLInputElement>(
        '[data-testid="inline-image-file-input"]',
      );
      expect(fileInput).toBeTruthy();
      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
      const fakeFile = new File([pngBytes], "diagram.png", { type: "image/png" });
      Object.defineProperty(fakeFile, "arrayBuffer", {
        value: async () => pngBytes.buffer,
      });
      Object.defineProperty(fileInput!, "files", {
        value: [fakeFile],
        configurable: true,
      });
      fileInput!.dispatchEvent(new Event("change", { bubbles: true }));

      await vi.waitFor(() => {
        expect(onSaveImage).toHaveBeenCalledWith(Array.from(pngBytes), "png", "diagram");
      });
      await vi.waitFor(() => {
        expect(root.querySelector('[data-testid="inline-image-placeholder"]')).toBeNull();
        expect(editor.action(getMarkdown())).toContain("![diagram](./assets/diagram.png)");
      });
    } finally {
      await dispose();
    }
  });

  it("inserts ![selected]() with caret inside parentheses when triggered interactively in Source Mode", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const cmView = new CmEditorView({
      state: EditorState.create({
        doc: "Photo",
        selection: { anchor: 0, head: 5 },
      }),
      parent: host,
    });
    try {
      const result = await executeSourceCommand(cmView, "format.image");
      expect(result.handled).toBe(true);
      expect(cmView.state.doc.toString()).toBe("![Photo]()");
      // Caret sits right between `(` and `)` at index 9
      expect(cmView.state.selection.main.head).toBe("![Photo](".length);
    } finally {
      cmView.destroy();
      host.remove();
    }
  });
});
