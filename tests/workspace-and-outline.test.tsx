// @vitest-environment jsdom
import { editorViewCtx } from "@milkdown/kit/core";
import { undo } from "@milkdown/kit/prose/history";
import { getMarkdown } from "@milkdown/kit/utils";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createMilkdownEditor } from "@/components/editor/milkdown/createMilkdownEditor";
import { GeneralTab } from "@/components/settings/GeneralTab";
import { FileTree } from "@/components/sidebar/FileTree";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { extractHeadingsFromMarkdown } from "@/utils/outline";
import {
  canDropOutlineSection,
  reorderMarkdownSection,
  reorderProseMirrorSection,
} from "@/utils/section-reorder";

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
  useSettingsStore.setState({
    localeSetting: "en",
    locale: "en",
    fileListViewMode: "tree",
    fileListSort: "mtime",
    spellcheckEnabled: false,
  });
});

afterEach(() => {
  cleanup();
  useWorkspaceStore.setState({ rootPath: null, tree: null });
});

describe("Module 3: Workspace articles view, spellcheck, and outline section reorder", () => {
  it("reorders Markdown sections with nested subheadings while protecting leading YAML Frontmatter", () => {
    const md = [
      "---",
      "title: Spec",
      "---",
      "",
      "# Section A",
      "",
      "Intro A",
      "",
      "## Sub A1",
      "",
      "Detail A1",
      "",
      "# Section B",
      "",
      "Body B",
      "",
      "# Section C",
      "",
      "Body C",
      "",
    ].join("\n");

    const headings = extractHeadingsFromMarkdown(md);
    // Index 0 = Section A (h1), 1 = Sub A1 (h2), 2 = Section B (h1), 3 = Section C (h1)
    expect(headings.map((h) => h.text)).toEqual(["Section A", "Sub A1", "Section B", "Section C"]);

    // Parent section cannot be dropped inside its own child heading
    expect(canDropOutlineSection(headings, 0, 1, "after")).toBe(false);
    // Dropping Section A right before Section B is a no-op
    expect(canDropOutlineSection(headings, 0, 2, "before")).toBe(false);
    // Moving Section C before Section A is valid
    expect(canDropOutlineSection(headings, 3, 0, "before")).toBe(true);

    const moved = reorderMarkdownSection(md, 3, 0, "before");
    expect(moved).not.toBeNull();
    // Frontmatter remains strictly at the top
    expect(moved?.startsWith("---\ntitle: Spec\n---\n")).toBe(true);
    // Section C now precedes Section A, and Sub A1 stays attached to Section A
    expect(moved!.indexOf("# Section C")).toBeLessThan(moved!.indexOf("# Section A"));
    expect(moved!.indexOf("# Section A")).toBeLessThan(moved!.indexOf("## Sub A1"));
    expect(moved!.indexOf("## Sub A1")).toBeLessThan(moved!.indexOf("# Section B"));
  });

  it("reorders ProseMirror sections in a single undoable transaction without displacing Frontmatter", async () => {
    const root = document.createElement("div");
    document.body.appendChild(root);

    const md = [
      "---",
      "author: taut",
      "---",
      "",
      "# Alpha",
      "",
      "Alpha text",
      "",
      "## Alpha Child",
      "",
      "Child text",
      "",
      "# Beta",
      "",
      "Beta text",
      "",
    ].join("\n");

    const editor = await createMilkdownEditor({
      root,
      defaultValue: md,
      getAssetToken: () => null,
      getPlatform: () => "web",
    });

    try {
      // Move Beta (heading index 2) before Alpha (heading index 0)
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const tr = reorderProseMirrorSection(view.state, 2, 0, "before");
        expect(tr).not.toBeNull();
        view.dispatch(tr!);
      });

      const afterMove = editor.action(getMarkdown());
      expect(afterMove.startsWith("---\nauthor: taut\n---")).toBe(true);
      expect(afterMove.indexOf("# Beta")).toBeLessThan(afterMove.indexOf("# Alpha"));
      expect(afterMove.indexOf("# Alpha")).toBeLessThan(afterMove.indexOf("## Alpha Child"));

      // Single Ctrl+Z reverts the entire section move cleanly
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        undo(view.state, view.dispatch);
      });
      const afterUndo = editor.action(getMarkdown());
      expect(afterUndo.indexOf("# Alpha")).toBeLessThan(afterUndo.indexOf("# Beta"));
    } finally {
      await editor.destroy();
      root.remove();
    }
  });

  it("keeps Outline indices aligned with ProseMirror for Setext headings and empty headings while preserving untouched DOM nodes", async () => {
    const md = [
      "Intro Setext",
      "===",
      "",
      "Intro body",
      "",
      "## ",
      "",
      "# Alpha",
      "",
      "Alpha body",
      "",
      "# Beta",
      "",
      "Beta body",
      "",
      "---",
      "",
    ].join("\n");

    // Setext heading is recognized, empty heading and trailing horizontal rule `---` are ignored
    const headings = extractHeadingsFromMarkdown(md);
    expect(headings.map((h) => ({ level: h.level, text: h.text }))).toEqual([
      { level: 1, text: "Intro Setext" },
      { level: 1, text: "Alpha" },
      { level: 1, text: "Beta" },
    ]);

    const root = document.createElement("div");
    document.body.appendChild(root);
    const editor = await createMilkdownEditor({
      root,
      defaultValue: md,
      getAssetToken: () => null,
      getPlatform: () => "web",
    });

    try {
      const introHeadingDomBefore = root.querySelector(".ProseMirror h1");
      // Move Beta (index 2) before Alpha (index 1) -> Intro Setext stays first AND its DOM node stays untouched!
      editor.action((ctx) => {
        const view = ctx.get(editorViewCtx);
        const tr = reorderProseMirrorSection(view.state, 2, 1, "before");
        expect(tr).not.toBeNull();
        view.dispatch(tr!);
      });

      const renderedHeadings = Array.from(root.querySelectorAll(".ProseMirror h1, .ProseMirror h2"))
        .map((el) => (el.textContent ?? "").trim())
        .filter(Boolean);
      expect(renderedHeadings).toEqual(["Intro Setext", "Beta", "Alpha"]);
      // Surgical delete+insert keeps untouched leading nodes mounted without DOM recreation
      expect(root.querySelector(".ProseMirror h1")).toBe(introHeadingDomBefore);
    } finally {
      await editor.destroy();
      root.remove();
    }
  });

  it("switches FileTree between Tree and Articles List views with live filtering and sort toggle", async () => {
    useWorkspaceStore.setState({
      rootPath: "D:/vault",
      tree: {
        name: "vault",
        path: "D:/vault",
        isDir: true,
        children: [
          { path: "D:/vault/zebra.md", name: "zebra.md", isDir: false },
          {
            path: "D:/vault/docs",
            name: "docs",
            isDir: true,
            children: [{ path: "D:/vault/docs/alpha.md", name: "alpha.md", isDir: false }],
          },
        ],
      },
    });

    render(<FileTree />);

    const toggleBtn = screen.getByTestId("file-view-toggle");
    fireEvent.click(toggleBtn);

    await waitFor(() => {
      expect(useSettingsStore.getState().fileListViewMode).toBe("articles");
      expect(screen.getByPlaceholderText("Filter articles…")).toBeTruthy();
    });

    expect(screen.getByText("zebra")).toBeTruthy();
    expect(screen.getByText("alpha")).toBeTruthy();

    // Filter down to alpha
    fireEvent.change(screen.getByPlaceholderText("Filter articles…"), {
      target: { value: "alp" },
    });
    expect(screen.queryByText("zebra")).toBeNull();
    expect(screen.getByText("alpha")).toBeTruthy();

    // Toggle sort mode
    fireEvent.click(screen.getByTestId("article-sort-toggle"));
    await waitFor(() => {
      expect(useSettingsStore.getState().fileListSort).toBe("name");
    });
  });

  it("prevents FileTree drag-drop on a file row from bubbling to root or auto-expanding a folder's own descendant", () => {
    useWorkspaceStore.setState({
      rootPath: "D:/vault",
      tree: {
        name: "vault",
        path: "D:/vault",
        isDir: true,
        children: [
          {
            path: "D:/vault/notes",
            name: "notes",
            isDir: true,
            children: [
              { path: "D:/vault/notes/a.md", name: "a.md", isDir: false },
              { path: "D:/vault/notes/b.md", name: "b.md", isDir: false },
              { path: "D:/vault/notes/sub", name: "sub", isDir: true, children: [] },
            ],
          },
        ],
      },
      expandedPaths: new Set(["D:/vault/notes"]),
    });

    render(<FileTree />);

    const fileA = screen.getByText("a.md").closest('[role="treeitem"]')!;
    const fileB = screen.getByText("b.md").closest('[role="treeitem"]')!;
    fireEvent.dragStart(fileA, { dataTransfer: { effectAllowed: "move" } });

    // Hovering & dropping on sibling file b.md must NOT set root drop target or bubble to root
    const dragOverB = new Event("dragover", { bubbles: true, cancelable: true });
    fireEvent(fileB, dragOverB);
    expect(dragOverB.defaultPrevented).toBe(false);
    fireEvent.drop(fileB);

    // Dragging folder `notes` over its own descendant `notes/sub` must also refuse drop
    const dirNotes = screen.getByText("notes").closest('[role="treeitem"]')!;
    const dirSub = screen.getByText("sub").closest('[role="treeitem"]')!;
    fireEvent.dragStart(dirNotes, { dataTransfer: { effectAllowed: "move" } });
    const dragOverSub = new Event("dragover", { bubbles: true, cancelable: true });
    fireEvent(dirSub, dragOverSub);
    expect(dragOverSub.defaultPrevented).toBe(false);
  });

  it("toggles Spell Check cleanly in GeneralTab and persists in settingsStore", async () => {
    render(<GeneralTab />);
    const toggle = screen.getByRole("switch", { name: /Spell Check/i });
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(toggle);
    await waitFor(() => {
      expect(useSettingsStore.getState().spellcheckEnabled).toBe(true);
      expect(toggle.getAttribute("aria-checked")).toBe("true");
    });
  });
});
