// @vitest-environment jsdom
import { editorViewCtx } from "@milkdown/kit/core";
import { TextSelection } from "@milkdown/kit/prose/state";
import { getMarkdown } from "@milkdown/kit/utils";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmojiPickerMenu } from "@/components/editor/EmojiPickerMenu";
import {
  shouldAutoPairBeforeChar,
  tryHandleAutoPairInput,
  tryHandlePairedBackspace,
} from "@/components/editor/milkdown/autoPairPlugin";
import { createMilkdownEditor } from "@/components/editor/milkdown/createMilkdownEditor";
import { GeneralTab } from "@/components/settings/GeneralTab";
import { useSettingsStore } from "@/stores/settingsStore";
import { filterEmojiShortcodes } from "@/utils/emoji-shortcodes";
import { parseEmojiTriggerInText } from "@/utils/emoji-trigger";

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

describe("Module 3: WYSIWYG Auto-Pair, Lazy Emoji Picker, and Sub/Sup Syntax", () => {
  beforeEach(async () => {
    await useSettingsStore.getState().setAutoPairSymbols(true);
    await useSettingsStore.getState().setLocaleSetting("en");
  });

  afterEach(async () => {
    cleanup();
    await useSettingsStore.getState().setAutoPairSymbols(true);
    await useSettingsStore.getState().setLocaleSetting("system");
  });

  it("auto-pairs brackets/quotes, skips over closing delimiters, deletes empty pairs on Backspace, and respects IME + setting toggle", async () => {
    expect(shouldAutoPairBeforeChar("")).toBe(true);
    expect(shouldAutoPairBeforeChar(" ")).toBe(true);
    expect(shouldAutoPairBeforeChar(")")).toBe(true);
    expect(shouldAutoPairBeforeChar("a")).toBe(false);

    const { view, unmount } = await mountTestEditor("abc");
    try {
      // Place caret at end of "abc" (pos 4)
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 4)));

      // Typing "(" inserts "()" with caret inside at pos 5
      expect(tryHandleAutoPairInput(view, 4, 4, "(")).toBe(true);
      expect(view.state.doc.textContent).toBe("abc()");
      expect(view.state.selection.from).toBe(5);

      // Typing ")" skips over the auto-inserted closing paren without duplicating
      expect(tryHandleAutoPairInput(view, 5, 5, ")")).toBe(true);
      expect(view.state.doc.textContent).toBe("abc()");
      expect(view.state.selection.from).toBe(6);

      // Move back inside "()" and press Backspace -> deletes both parens
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 5)));
      expect(tryHandlePairedBackspace(view)).toBe(true);
      expect(view.state.doc.textContent).toBe("abc");
      expect(view.state.selection.from).toBe(4);

      // Do not auto-pair `"` right after alphanumeric (e.g., `5"`)
      expect(tryHandleAutoPairInput(view, 4, 4, '"')).toBe(false);

      // Insert a space, then `"` should auto-pair and skip on closing `"`
      view.dispatch(view.state.tr.insertText(" ", 4, 4));
      expect(tryHandleAutoPairInput(view, 5, 5, '"')).toBe(true);
      expect(view.state.doc.textContent).toBe('abc ""');
      expect(view.state.selection.from).toBe(6);
      expect(tryHandleAutoPairInput(view, 6, 6, '"')).toBe(true);
      expect(view.state.selection.from).toBe(7);

      // IME composition must completely bypass auto-pair
      Object.defineProperty(view, "composing", { value: true, configurable: true });
      expect(tryHandleAutoPairInput(view, 7, 7, "(")).toBe(false);
      Object.defineProperty(view, "composing", { value: false, configurable: true });

      // Disabling setting disables auto-pair
      await useSettingsStore.getState().setAutoPairSymbols(false);
      expect(tryHandleAutoPairInput(view, 7, 7, "(")).toBe(false);
    } finally {
      await unmount();
    }
  });

  it("wraps selected text with brackets, quotes, inline Markdown marks, and inline math", async () => {
    const { view, unmount } = await mountTestEditor("hello world");
    try {
      // Select "hello" (pos 1..6) and wrap with "("
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1, 6)));
      expect(tryHandleAutoPairInput(view, 1, 6, "(")).toBe(true);
      expect(view.state.doc.textContent).toBe("(hello) world");
      expect(view.state.selection.from).toBe(2);
      expect(view.state.selection.to).toBe(7);

      // Wrap still-selected "hello" with "*" -> toggles emphasis mark
      expect(tryHandleAutoPairInput(view, 2, 7, "*")).toBe(true);
      expect(view.state.doc.rangeHasMark(2, 7, view.state.schema.marks.emphasis)).toBe(true);

      // Wrap still-selected "hello" with "=" -> toggles highlight mark
      expect(tryHandleAutoPairInput(view, 2, 7, "=")).toBe(true);
      expect(view.state.doc.rangeHasMark(2, 7, view.state.schema.marks.highlight)).toBe(true);

      // Select "world" (pos 9..14) and wrap with "$" -> converts into math_inline node
      const worldStart = view.state.doc.textContent.indexOf("world") + 1;
      const worldEnd = worldStart + 5;
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, worldStart, worldEnd)),
      );
      expect(tryHandleAutoPairInput(view, worldStart, worldEnd, "$")).toBe(true);

      let foundMathValue: string | null = null;
      view.state.doc.descendants((node) => {
        if (node.type.name === "math_inline") {
          foundMathValue = String(node.attrs.value ?? "");
        }
      });
      expect(foundMathValue).toBe("world");
    } finally {
      await unmount();
    }
  });

  it("parses and roundtrips ~sub~ and ^sup^ cleanly while preserving strikethrough, footnotes, ranges, and raw HTML", async () => {
    const sample = [
      "Water is H~2~O and area is x^2^.",
      "",
      "Keep ~~deleted~~, range 10 ~ 20 ~ 30, approx ~100ms, power 2^10, and note[^1].",
      "",
      "Raw HTML H<sub>2</sub>O and X<sup>2</sup> remain untouched.",
      "",
      "[^1]: Footnote body.",
    ].join("\n");

    const { host, editor, view, unmount } = await mountTestEditor(sample);
    try {
      let subText = "";
      let supText = "";
      let strikeText = "";
      let footnoteRefCount = 0;

      view.state.doc.descendants((node) => {
        if (node.isText) {
          if (node.marks.some((m) => m.type.name === "subscript")) {
            subText += node.text ?? "";
          }
          if (node.marks.some((m) => m.type.name === "superscript")) {
            supText += node.text ?? "";
          }
          if (node.marks.some((m) => m.type.name === "strike_through")) {
            strikeText += node.text ?? "";
          }
        }
        if (node.type.name === "footnote_reference") {
          footnoteRefCount += 1;
        }
      });

      expect(subText).toBe("2");
      expect(supText).toBe("2");
      expect(strikeText).toBe("deleted");
      expect(footnoteRefCount).toBe(1);
      expect(host.querySelector("sub.taut-sub")?.textContent).toBe("2");
      expect(host.querySelector("sup.taut-sup")?.textContent).toBe("2");

      // Placing caret inside `2` of `H~2~O` triggers inline syntax reveal (`~`)
      const firstParaText = view.state.doc.firstChild?.textContent ?? "";
      const subOffset = firstParaText.indexOf("2");
      view.dispatch(
        view.state.tr.setSelection(TextSelection.create(view.state.doc, 1 + subOffset)),
      );
      const revealedMarkers = Array.from(host.querySelectorAll(".taut-inline-syntax")).map(
        (el) => el.textContent,
      );
      expect(revealedMarkers).toEqual(["~", "~"]);

      // Mutate first and second paragraphs to force remark serializer (bypassing preserveSourceCtx cache)
      const endOfFirstPara = 1 + firstParaText.length;
      const secondPara = view.state.doc.child(1);
      const endOfSecondPara =
        1 + (view.state.doc.firstChild?.nodeSize ?? 0) + secondPara.textContent.length;
      view.dispatch(
        view.state.tr
          .insertText("!", endOfSecondPara, endOfSecondPara)
          .insertText("!", endOfFirstPara, endOfFirstPara),
      );
      const serialized = editor.action(getMarkdown());
      expect(serialized).toContain("H~2~O");
      expect(serialized).toContain("x^2^.!");
      expect(serialized).toContain("~~deleted~~");
      expect(serialized).toContain("2^10");
      expect(serialized).toContain("note[^1]");
      expect(serialized).toContain("<sub>2</sub>");
      expect(serialized).toContain("<sup>2</sup>");

      // Double-roundtrip idempotency & rendered text fidelity check
      const second = await mountTestEditor(serialized);
      try {
        expect(second.view.state.doc.textContent).toContain("10 ~ 20 ~ 30");
        expect(second.view.state.doc.textContent).toContain("~100ms");
        const pass2 = second.editor.action(getMarkdown());
        expect(pass2).toBe(serialized);
      } finally {
        await second.unmount();
      }
    } finally {
      await unmount();
    }
  });

  it("parses :emoji: triggers safely, filters shortcodes by prefix and aliases, and supports EmojiPickerMenu keyboard nav", () => {
    expect(parseEmojiTriggerInText(":ro")).toEqual({ query: "ro", triggerLength: 3 });
    expect(parseEmojiTriggerInText("Ship it :rocket")).toEqual({
      query: "rocket",
      triggerLength: 7,
    });
    expect(parseEmojiTriggerInText("（:bulb")).toEqual({ query: "bulb", triggerLength: 5 });

    // Must ignore URLs, timestamps, single-char triggers, and identifier colons
    expect(parseEmojiTriggerInText("https://example.com")).toBeNull();
    expect(parseEmojiTriggerInText("12:30")).toBeNull();
    expect(parseEmojiTriggerInText("foo:bar")).toBeNull();
    expect(parseEmojiTriggerInText(":a")).toBeNull();
    expect(parseEmojiTriggerInText(":")).toBeNull();

    expect(filterEmojiShortcodes("rocket")[0]?.emoji).toBe("🚀");
    expect(
      filterEmojiShortcodes("ro")
        .slice(0, 2)
        .map((e) => e.shortcode),
    ).toEqual(["rocket", "robot"]);
    expect(filterEmojiShortcodes("ship")[0]?.emoji).toBe("🚀");
    expect(filterEmojiShortcodes("done")[0]?.emoji).toBe("✅");
    expect(filterEmojiShortcodes("nonexistent-xyz")).toEqual([]);

    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(
      <EmojiPickerMenu
        state={{
          from: 4,
          to: 7,
          query: "ro",
          anchorRect: { top: 120, bottom: 140, left: 100 },
        }}
        onSelect={onSelect}
        onClose={onClose}
      />,
    );

    const options = screen.getAllByRole("option");
    expect(options.length).toBeGreaterThanOrEqual(2);
    expect(options[0].getAttribute("aria-selected")).toBe("true");

    // IME composition must not hijack Enter
    const composingEnter = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(composingEnter, "isComposing", { value: true });
    window.dispatchEvent(composingEnter);
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1].getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(window, { key: "ArrowUp" });
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("🚀", { from: 4, to: 7 });

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders and persists the auto-pair symbols preference toggle in GeneralTab", async () => {
    render(<GeneralTab />);
    const toggle = screen.getByTestId("auto-pair-toggle");
    expect(toggle.getAttribute("aria-checked")).toBe("true");

    fireEvent.click(toggle);
    await waitFor(() => {
      expect(useSettingsStore.getState().autoPairSymbols).toBe(false);
      expect(toggle.getAttribute("aria-checked")).toBe("false");
    });
  });
});
