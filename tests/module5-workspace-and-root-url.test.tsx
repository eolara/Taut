// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractTyporaRootUrl } from "@/components/editor/milkdown/frontmatter";
import { FileTree } from "@/components/sidebar/FileTree";
import { isRootRelativeAssetSrc, resolveAssetUrl, resolveSrcset } from "@/services/asset-url";
import type { FileNode } from "@/services/tauri-api";
import { useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { flattenFileTree } from "@/utils/file-tree";

const SAMPLE_TREE: FileNode = {
  path: "D:\\blog",
  name: "blog",
  isDir: true,
  children: [
    {
      path: "D:\\blog\\guides",
      name: "guides",
      isDir: true,
      children: [
        { path: "D:\\blog\\guides\\intro.md", name: "intro.md", isDir: false },
        { path: "D:\\blog\\guides\\setup.md", name: "setup.md", isDir: false },
      ],
    },
    { path: "D:\\blog\\README.md", name: "README.md", isDir: false },
  ],
};

describe("Module 5: FileTree Keyboard Nav, Hidden Files Toggle, and typora-root-url", () => {
  beforeEach(async () => {
    useWorkspaceStore.getState().clearWorkspace();
    await useSettingsStore.getState().setFileListViewMode("tree");
    await useSettingsStore.getState().setShowHiddenFiles(false);
    await useSettingsStore.getState().setLocaleSetting("en");
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    useWorkspaceStore.getState().clearWorkspace();
    await useSettingsStore.getState().setShowHiddenFiles(false);
    await useSettingsStore.getState().setLocaleSetting("system");
  });

  it("extracts YAML typora-root-url accurately while ignoring body prose and comments", () => {
    expect(extractTyporaRootUrl("---\ntitle: Post\ntypora-root-url: ../public\n---\n# Hi")).toBe(
      "../public",
    );
    expect(extractTyporaRootUrl('\uFEFF---\r\nTypora-Root-Url: "./static"\r\n---\r\nBody')).toBe(
      "./static",
    );
    expect(extractTyporaRootUrl("---\ntypora-root-url: '../assets' \n...\nBody")).toBe("../assets");
    expect(extractTyporaRootUrl("---\ntypora-root-url: ../public # site root\n---\nBody")).toBe(
      "../public",
    );

    // Must ignore lines outside frontmatter or missing directive
    expect(extractTyporaRootUrl("# Title\n\ntypora-root-url: ../public")).toBeNull();
    expect(extractTyporaRootUrl("---\ntitle: No Root\n---\n# Body")).toBeNull();
    expect(extractTyporaRootUrl("---\ntypora-root-url:   \n---\n")).toBeNull();
  });

  it("routes root-relative /images/... URLs to rootAssetToken without affecting local ./assets/ or external URLs", () => {
    expect(isRootRelativeAssetSrc("/images/arch.png")).toBe(true);
    expect(isRootRelativeAssetSrc("//cdn.example.com/a.png")).toBe(false);
    expect(isRootRelativeAssetSrc("./assets/a.png")).toBe(false);
    expect(isRootRelativeAssetSrc("https://example.com/a.png")).toBe(false);

    // Root-relative uses rootAssetToken (tok-root); doc-relative keeps assetToken (tok-doc)
    expect(resolveAssetUrl("/images/arch.png", "tok-doc", "windows", "tok-root")).toBe(
      "http://taut-img.localhost/tok-root/images/arch.png",
    );
    expect(resolveAssetUrl("/images/arch.png#w=60%", "tok-doc", "macos", "tok-root")).toBe(
      "taut-img://localhost/tok-root/images/arch.png",
    );
    expect(resolveAssetUrl("./assets/local.png", "tok-doc", "windows", "tok-root")).toBe(
      "http://taut-img.localhost/tok-doc/assets/local.png",
    );
    expect(resolveAssetUrl("//cdn.example.com/a.png", "tok-doc", "windows", "tok-root")).toBe(
      "//cdn.example.com/a.png",
    );

    // Srcset resolves mixed root-relative and doc-relative images cleanly
    expect(
      resolveSrcset("/img/dark.svg 1x, ./assets/light.svg 2x", "tok-doc", "linux", "tok-root"),
    ).toBe(
      "taut-img://localhost/tok-root/img/dark.svg 1x, taut-img://localhost/tok-doc/assets/light.svg 2x",
    );
  });

  it("tracks parentPath in flattenFileTree and supports full keyboard nav (Arrows, Home/End, F2, Delete)", async () => {
    const flat = flattenFileTree(SAMPLE_TREE, new Set(["D:\\blog", "D:\\blog\\guides"]));
    expect(flat.map((r) => [r.node.name, r.parentPath])).toEqual([
      ["guides", null],
      ["intro.md", "D:\\blog\\guides"],
      ["setup.md", "D:\\blog\\guides"],
      ["README.md", null],
    ]);

    const invokeCalls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: async (cmd: string, args?: Record<string, unknown>) => {
        invokeCalls.push({ cmd, args });
        if (cmd === "refresh_workspace_tree") {
          return SAMPLE_TREE;
        }
        return undefined;
      },
    };

    useWorkspaceStore.getState().setWorkspace(SAMPLE_TREE);
    render(<FileTree />);

    const viewport = screen.getByTestId("file-tree-viewport");
    viewport.focus();

    // ArrowDown -> focuses first row (`guides`)
    fireEvent.keyDown(viewport, { key: "ArrowDown" });
    expect(
      viewport.querySelector('[data-tree-focused="true"]')?.getAttribute("data-tree-path"),
    ).toBe("D:\\blog\\guides");

    // ArrowRight -> expands `guides` folder
    fireEvent.keyDown(viewport, { key: "ArrowRight" });
    expect(useWorkspaceStore.getState().expandedPaths.has("D:\\blog\\guides")).toBe(true);

    // Second ArrowRight -> moves focus into first child (`guides/intro.md`)
    fireEvent.keyDown(viewport, { key: "ArrowRight" });
    expect(
      viewport.querySelector('[data-tree-focused="true"]')?.getAttribute("data-tree-path"),
    ).toBe("D:\\blog\\guides\\intro.md");

    // ArrowLeft on child file -> jumps focus back up to parent folder (`guides`)
    fireEvent.keyDown(viewport, { key: "ArrowLeft" });
    expect(
      viewport.querySelector('[data-tree-focused="true"]')?.getAttribute("data-tree-path"),
    ).toBe("D:\\blog\\guides");

    // Second ArrowLeft on expanded folder -> collapses `guides`
    fireEvent.keyDown(viewport, { key: "ArrowLeft" });
    expect(useWorkspaceStore.getState().expandedPaths.has("D:\\blog\\guides")).toBe(false);

    // End -> jumps to last row (`README.md`)
    fireEvent.keyDown(viewport, { key: "End" });
    expect(
      viewport.querySelector('[data-tree-focused="true"]')?.getAttribute("data-tree-path"),
    ).toBe("D:\\blog\\README.md");

    // F2 -> opens inline rename input prefilled with `README.md`
    fireEvent.keyDown(viewport, { key: "F2" });
    const renameInput = screen.getByDisplayValue("README.md");
    expect(renameInput).toBeTruthy();
    fireEvent.keyDown(renameInput, { key: "Escape" });

    // Focus MUST be restored to viewport immediately after Escape so ArrowUp works without clicking
    expect(document.activeElement).toBe(viewport);

    // ArrowUp -> moves focus back to `guides` folder; pressing Delete on a directory must prompt first!
    fireEvent.keyDown(viewport, { key: "ArrowUp" });
    expect(
      viewport.querySelector('[data-tree-focused="true"]')?.getAttribute("data-tree-path"),
    ).toBe("D:\\blog\\guides");

    fireEvent.keyDown(viewport, { key: "Delete" });
    expect(screen.getByTestId("tree-delete-dir-confirm")).toBeTruthy();
    expect(invokeCalls.some((c) => c.cmd === "delete_entry")).toBe(false);

    // Cancel directory deletion restores focus to viewport without deleting
    fireEvent.click(screen.getByTestId("tree-delete-dir-cancel-btn"));
    expect(screen.queryByTestId("tree-delete-dir-confirm")).toBeNull();
    expect(document.activeElement).toBe(viewport);

    // Delete on directory -> Confirm actually moves directory to Recycle Bin
    fireEvent.keyDown(viewport, { key: "Delete" });
    fireEvent.click(screen.getByTestId("tree-delete-dir-confirm-btn"));
    await waitFor(() => {
      expect(
        invokeCalls.some((c) => c.cmd === "delete_entry" && c.args?.path === "D:\\blog\\guides"),
      ).toBe(true);
    });

    // End -> focuses `README.md` (single file), Delete moves directly to Recycle Bin
    fireEvent.keyDown(viewport, { key: "End" });
    fireEvent.keyDown(viewport, { key: "Delete" });
    await waitFor(() => {
      expect(
        invokeCalls.some((c) => c.cmd === "delete_entry" && c.args?.path === "D:\\blog\\README.md"),
      ).toBe(true);
    });
  });

  it("restores viewport focus when clicking an article card so arrow keys continue navigating", async () => {
    await useSettingsStore.getState().setFileListViewMode("articles");
    useWorkspaceStore.getState().setWorkspace(SAMPLE_TREE);
    render(<FileTree />);

    const viewport = screen.getByTestId("file-tree-viewport");
    const card = await screen.findByText("README");
    fireEvent.click(card.closest("button")!);
    expect(document.activeElement).toBe(viewport);
  });

  it("toggles Show Hidden Files in workspace popover and refreshes workspace with includeHidden=true", async () => {
    const invokeCalls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: async (cmd: string, args?: Record<string, unknown>) => {
        invokeCalls.push({ cmd, args });
        if (cmd === "refresh_workspace_tree") {
          return SAMPLE_TREE;
        }
        return undefined;
      },
    };

    useWorkspaceStore.getState().setWorkspace(SAMPLE_TREE);
    render(<FileTree />);

    fireEvent.click(screen.getByTestId("sidebar-workspace-menu"));
    const hiddenToggle = screen.getByTestId("toggle-hidden-files");
    expect(hiddenToggle.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(hiddenToggle);
    await waitFor(() => {
      expect(useSettingsStore.getState().showHiddenFiles).toBe(true);
      expect(
        invokeCalls.some(
          (c) => c.cmd === "refresh_workspace_tree" && c.args?.includeHidden === true,
        ),
      ).toBe(true);
    });
  });

  it("forwards frontmatter typora-root-url during standalone HTML export", async () => {
    const { exportCurrentDocumentHtml } = await import("@/services/export-actions");
    const invokeCalls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      invoke: async (cmd: string, args?: Record<string, unknown>) => {
        invokeCalls.push({ cmd, args });
        if (cmd === "pick_export_file_dialog") {
          return "D:\\blog\\out.html";
        }
        return undefined;
      },
    };

    const editorHost = document.createElement("div");
    editorHost.className = "taut-editor";
    editorHost.innerHTML =
      '<div class="ProseMirror"><p><img data-raw-src="/images/arch.png" src="http://taut-img.localhost/tok-root/images/arch.png" /></p></div>';
    document.body.appendChild(editorHost);

    try {
      useEditorStore.setState({
        filePath: "D:\\blog\\posts\\hello.md",
        title: "hello.md",
        mode: "wysiwyg",
        content: "---\ntypora-root-url: ../public\n---\n![arch](/images/arch.png)\n",
      });

      const outcome = await exportCurrentDocumentHtml((k) => k);
      expect(outcome.ok).toBe(true);
      const htmlCall = invokeCalls.find((c) => c.cmd === "export_html");
      expect(htmlCall?.args?.typoraRootUrl).toBe("../public");
      expect(htmlCall?.args?.docPath).toBe("D:\\blog\\posts\\hello.md");
    } finally {
      editorHost.remove();
    }
  });
});
