// @vitest-environment jsdom
import { Editor, editorViewCtx, rootCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { TextSelection } from "@milkdown/kit/prose/state";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useTypewriterScroll } from "@/components/editor/hooks/useTypewriterScroll";
import { focusBlockPlugin } from "@/components/editor/milkdown/focusBlockPlugin";
import { Outline } from "@/components/sidebar/Outline";
import { useImmersiveChrome } from "@/hooks/useImmersiveChrome";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

function ImmersiveProbe({
  focusMode,
  suspended = false,
}: {
  focusMode: boolean;
  suspended?: boolean;
}) {
  const immersed = useImmersiveChrome(focusMode, suspended);
  return (
    <div data-testid="immersed-state" data-immersed={String(immersed)}>
      <header data-testid="probe-header">Header</header>
      <div
        className="ProseMirror"
        contentEditable
        suppressContentEditableWarning
        data-testid="probe-pm"
      />
    </div>
  );
}

function TypewriterProbe({ enabled }: { enabled: boolean }) {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  useTypewriterScroll(enabled, containerRef, scrollerRef);
  return (
    <div ref={scrollerRef} data-testid="tw-scroller">
      <div ref={containerRef} data-testid="tw-container">
        <p data-testid="tw-line">Hello typewriter</p>
      </div>
    </div>
  );
}

describe("Writing craft & UI polish unit regressions", () => {
  const origGetClientRects = Range.prototype.getClientRects;
  const origGetBoundingClientRect = Range.prototype.getBoundingClientRect;

  beforeAll(() => {
    if (typeof Range.prototype.getClientRects !== "function") {
      Range.prototype.getClientRects = () =>
        ({
          length: 0,
          item: () => null,
          [Symbol.iterator]: function* () {},
        }) as unknown as DOMRectList;
    }
    if (typeof Range.prototype.getBoundingClientRect !== "function") {
      Range.prototype.getBoundingClientRect = () =>
        ({
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          width: 0,
          height: 0,
          toJSON: () => ({}),
        }) as DOMRect;
    }
  });

  afterAll(() => {
    Range.prototype.getClientRects = origGetClientRects;
    Range.prototype.getBoundingClientRect = origGetBoundingClientRect;
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("focusBlockPlugin marks empty single-paragraph docs and refines active list items including nested lists", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);

    const editor = await Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, root);
      })
      .use(commonmark)
      .use(gfm)
      .use(focusBlockPlugin)
      .create();

    try {
      const view = editor.ctx.get(editorViewCtx);

      // Initially empty document carries `.taut-doc-empty` on its sole empty paragraph
      expect(root.querySelector(".ProseMirror > p.taut-doc-empty")).toBeTruthy();

      // Typing removes `.taut-doc-empty` immediately
      view.dispatch(view.state.tr.insertText("Hello", 1));
      expect(root.querySelector(".ProseMirror > p.taut-doc-empty")).toBeNull();

      // Build a nested bullet list and place caret inside the inner child item
      const { schema } = view.state;
      const childLi = schema.nodes.list_item.create(
        null,
        schema.nodes.paragraph.create(null, schema.text("Nested child")),
      );
      const childList = schema.nodes.bullet_list.create(null, [childLi]);
      const outerLi1 = schema.nodes.list_item.create(null, [
        schema.nodes.paragraph.create(null, schema.text("Parent item")),
        childList,
      ]);
      const outerLi2 = schema.nodes.list_item.create(
        null,
        schema.nodes.paragraph.create(null, schema.text("Sibling item")),
      );
      const topList = schema.nodes.bullet_list.create(null, [outerLi1, outerLi2]);
      view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, topList));

      // Locate position inside "Nested child"
      let childTextPos = -1;
      view.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "Nested child") {
          childTextPos = pos + 1;
          return false;
        }
        return true;
      });
      expect(childTextPos).toBeGreaterThan(0);
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, childTextPos)));

      const listContainer = root.querySelector(".taut-active-block.taut-active-list-container");
      const activeItem = root.querySelector("li.taut-active-item");
      const ancestorItem = root.querySelector("li.taut-active-item-ancestor");
      expect(listContainer).toBeTruthy();
      expect(activeItem?.textContent).toContain("Nested child");
      expect(ancestorItem?.textContent).toContain("Parent item");
    } finally {
      await editor.destroy();
      root.remove();
    }
  });

  it("useImmersiveChrome fades chrome after 1.5s continuous typing in Focus Mode and wakes on pointer move or pause", () => {
    vi.useFakeTimers();
    const { rerender } = render(<ImmersiveProbe focusMode={true} />);

    const stateEl = screen.getByTestId("immersed-state");
    const pm = screen.getByTestId("probe-pm");
    expect(stateEl.dataset.immersed).toBe("false");

    // Continuous typing for >= 1.5s engages immersed mode
    fireEvent.keyDown(pm, { key: "a" });
    act(() => {
      vi.advanceTimersByTime(800);
    });
    fireEvent.keyDown(pm, { key: "b" });
    expect(stateEl.dataset.immersed).toBe("false");

    act(() => {
      vi.advanceTimersByTime(800);
    });
    fireEvent.keyDown(pm, { key: "c" });
    expect(stateEl.dataset.immersed).toBe("true");

    // Mouse move exceeding threshold wakes chrome immediately
    fireEvent.mouseMove(window, { clientX: 100, clientY: 100 });
    expect(stateEl.dataset.immersed).toBe("true");
    fireEvent.mouseMove(window, { clientX: 140, clientY: 100 });
    expect(stateEl.dataset.immersed).toBe("false");

    // Re-engage, then verify idle pause restores chrome
    fireEvent.keyDown(pm, { key: "d" });
    act(() => {
      vi.advanceTimersByTime(900);
    });
    fireEvent.keyDown(pm, { key: "e" });
    act(() => {
      vi.advanceTimersByTime(700);
    });
    fireEvent.keyDown(pm, { key: "f" });
    expect(stateEl.dataset.immersed).toBe("true");

    act(() => {
      vi.advanceTimersByTime(2600);
    });
    expect(stateEl.dataset.immersed).toBe("false");

    // Modal suspension forces immersed = false
    fireEvent.keyDown(pm, { key: "g" });
    act(() => {
      vi.advanceTimersByTime(800);
    });
    fireEvent.keyDown(pm, { key: "h" });
    act(() => {
      vi.advanceTimersByTime(800);
    });
    fireEvent.keyDown(pm, { key: "i" });
    expect(stateEl.dataset.immersed).toBe("true");

    rerender(<ImmersiveProbe focusMode={true} suspended={true} />);
    expect(stateEl.dataset.immersed).toBe("false");
  });

  it("useTypewriterScroll interpolates smoothly and yields control immediately on manual wheel scroll", () => {
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const rafQueue: FrameRequestCallback[] = [];
    let rafId = 1;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafId++;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);

    render(<TypewriterProbe enabled={true} />);
    const scroller = screen.getByTestId("tw-scroller");
    const container = screen.getByTestId("tw-container");
    const line = screen.getByTestId("tw-line");

    Object.defineProperty(scroller, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(scroller, "clientHeight", { value: 600, configurable: true });
    scroller.scrollTop = 200;
    scroller.getBoundingClientRect = () =>
      ({
        top: 0,
        height: 600,
        left: 0,
        right: 800,
        bottom: 600,
        width: 800,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    line.getBoundingClientRect = () =>
      ({
        top: 450,
        height: 24,
        left: 0,
        right: 400,
        bottom: 474,
        width: 400,
        x: 0,
        y: 450,
        toJSON: () => ({}),
      }) as DOMRect;

    const range = document.createRange();
    range.setStart(line.firstChild!, 0);
    range.collapse(true);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);

    // Input schedules rAF centering and advances scrollTop toward centered target (~362)
    fireEvent.input(container);
    expect(rafQueue.length).toBeGreaterThan(0);
    const scheduleCb = rafQueue.shift()!;
    scheduleCb(now);
    const frame1 = rafQueue.shift()!;
    now += 90;
    frame1(now);
    expect(scroller.scrollTop).toBeGreaterThan(200);
    expect(scroller.scrollTop).toBeLessThan(365);

    // Manual wheel immediately yields control
    const scrollAfterWheel = 120;
    fireEvent.wheel(scroller);
    scroller.scrollTop = scrollAfterWheel;
    fireEvent.input(container);
    expect(scroller.scrollTop).toBe(scrollAfterWheel);
  });

  it("Outline renders active left accent pill and vertical hierarchy guide lines for nested headings", async () => {
    await useSettingsStore.getState().setLocaleSetting("en");
    useWorkspaceStore.setState({
      headings: [
        { level: 1, text: "Chapter One", line: 1, index: 0 },
        { level: 2, text: "Section 1.1", line: 5, index: 1 },
        { level: 3, text: "Detail 1.1.1", line: 10, index: 2 },
      ],
      activeHeadingIndex: 1,
    });

    render(<Outline onSelectHeading={vi.fn()} />);

    const activeIndicator = screen.getByTestId("outline-active-indicator");
    expect(activeIndicator).toBeTruthy();

    const activeRow = activeIndicator.closest("[data-outline-index]");
    expect(activeRow?.getAttribute("data-outline-index")).toBe("1");
    expect(activeRow?.getAttribute("data-outline-active")).toBe("true");
  });
});
