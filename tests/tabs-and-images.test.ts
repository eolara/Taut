import { beforeEach, describe, expect, it } from "vitest";
import {
  createMilkdownEditor,
  roundtripMarkdown,
} from "@/components/editor/milkdown/createMilkdownEditor";
import {
  isLocalAssetsImageSrc,
  parseImageWidthPercent,
  setImageWidthPercent,
} from "@/services/asset-url";
import { useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { getTabIdsForCloseScope } from "@/stores/tab-helpers";

describe("Multi-tab document lifecycle & image width utilities", () => {
  beforeEach(() => {
    useEditorStore.getState().newDocument();
  });

  it("reuses untouched blank tab, opens additional documents in new tabs, deduplicates, and preserves per-tab state", () => {
    const store = useEditorStore.getState();

    // First document reuses the empty blank tab (tabs.length stays 1 -> TabBar auto-hidden)
    store.loadDocument(
      {
        path: "D:/docs/first.md",
        fileName: "first.md",
        content: "# First\n",
        mtimeMs: 1,
        lineEnding: "lf",
        hasBom: false,
        assetToken: "tok-1",
      },
      { openInNewTab: true },
    );
    expect(useEditorStore.getState().tabs.length).toBe(1);
    useEditorStore.getState().updateContent("# First Edited\n");
    useEditorStore.getState().setActiveScrollRatio(0.42);
    expect(useEditorStore.getState().isDirty).toBe(true);

    // Second document opens in a new tab without disturbing first tab's dirty content or scroll
    useEditorStore.getState().loadDocument(
      {
        path: "D:/docs/second.md",
        fileName: "second.md",
        content: "# Second\n",
        mtimeMs: 2,
        lineEnding: "crlf",
        hasBom: true,
        assetToken: "tok-2",
      },
      { openInNewTab: true },
    );
    const afterSecond = useEditorStore.getState();
    expect(afterSecond.tabs.length).toBe(2);
    expect(afterSecond.filePath).toBe("D:/docs/second.md");
    expect(afterSecond.isDirty).toBe(false);
    expect(afterSecond.hasAnyDirtyTab()).toBe(true);

    // Loading an already-open path switches to that tab and preserves its unsaved edits & scrollRatio
    useEditorStore.getState().loadDocument(
      {
        path: "d:/docs/FIRST.md",
        fileName: "first.md",
        content: "# Disk Copy\n",
        mtimeMs: 1,
        lineEnding: "lf",
        hasBom: false,
        assetToken: "tok-1",
      },
      { openInNewTab: true },
    );
    const switchedBack = useEditorStore.getState();
    expect(switchedBack.tabs.length).toBe(2);
    expect(switchedBack.content).toBe("# First Edited\n");
    expect(switchedBack.isDirty).toBe(true);
    expect(switchedBack.activeScrollRatio).toBeCloseTo(0.42, 4);

    // Force reload replaces content in place
    useEditorStore.getState().loadDocument(
      {
        path: "D:/docs/first.md",
        fileName: "first.md",
        content: "# Reloaded From Disk\n",
        mtimeMs: 3,
        lineEnding: "lf",
        hasBom: false,
        assetToken: "tok-1",
      },
      { openInNewTab: true, forceReload: true },
    );
    expect(useEditorStore.getState().content).toBe("# Reloaded From Disk\n");
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it("supports tab reordering, cycling, closing with closed-tab history, and untitled restore", async () => {
    useEditorStore.getState().openNewTab();
    useEditorStore.getState().updateContent("Untitled Draft");
    const [tabA, tabB] = useEditorStore.getState().tabs;
    expect(useEditorStore.getState().tabs.length).toBe(2);

    // Reorder tabs
    useEditorStore.getState().reorderTabs(tabB.id, tabA.id);
    expect(useEditorStore.getState().tabs[0].id).toBe(tabB.id);

    // Cycle tab
    useEditorStore.getState().cycleTab(1);
    expect(useEditorStore.getState().activeTabId).toBe(tabA.id);

    // Close tabB -> pushes onto closedTabs
    useEditorStore.getState().closeTab(tabB.id);
    expect(useEditorStore.getState().tabs.length).toBe(1);
    const popped = useEditorStore.getState().popClosedTab();
    expect(popped?.content).toBe("Untitled Draft");

    // Restore untitled tab
    useEditorStore.getState().restoreUntitledTab(popped!);
    expect(useEditorStore.getState().tabs.length).toBe(2);
    expect(useEditorStore.getState().content).toBe("Untitled Draft");

    // Settings toggle persistence
    await useSettingsStore.getState().setOpenFilesInNewTab(false);
    expect(useSettingsStore.getState().openFilesInNewTab).toBe(false);
    await useSettingsStore.getState().setOpenFilesInNewTab(true);
    expect(useSettingsStore.getState().openFilesInNewTab).toBe(true);
  });

  it("computes close scopes and batch-closes tabs atomically while preserving active focus and history", () => {
    const load = (name: string) => {
      useEditorStore.getState().loadDocument(
        {
          path: `D:/docs/${name}`,
          fileName: name,
          content: `# ${name}\n`,
          mtimeMs: 1,
          lineEnding: "lf",
          hasBom: false,
          assetToken: `tok-${name}`,
        },
        { openInNewTab: true },
      );
    };

    load("a.md");
    load("b.md");
    useEditorStore.getState().updateContent("# b dirty\n");
    load("c.md");
    load("d.md");
    load("e.md");

    const tabs = useEditorStore.getState().tabs;
    expect(tabs.map((t) => t.title)).toEqual(["a.md", "b.md", "c.md", "d.md", "e.md"]);
    const [tabA, tabB, tabC, tabD, tabE] = tabs;

    expect(getTabIdsForCloseScope(tabs, tabA.id, "left")).toEqual([]);
    expect(getTabIdsForCloseScope(tabs, tabE.id, "right")).toEqual([]);
    expect(getTabIdsForCloseScope(tabs, tabC.id, "left")).toEqual([tabA.id, tabB.id]);
    expect(getTabIdsForCloseScope(tabs, tabC.id, "right")).toEqual([tabD.id, tabE.id]);
    expect(getTabIdsForCloseScope(tabs, tabC.id, "others")).toEqual([
      tabA.id,
      tabB.id,
      tabD.id,
      tabE.id,
    ]);
    expect(getTabIdsForCloseScope(tabs, tabC.id, "saved")).toEqual([
      tabA.id,
      tabC.id,
      tabD.id,
      tabE.id,
    ]);
    expect(getTabIdsForCloseScope(tabs, tabC.id, "all")).toEqual(tabs.map((t) => t.id));
    expect(getTabIdsForCloseScope(tabs, "missing-id", "left")).toEqual([]);

    // Active tab is tabE; closing tabs to the left of tabC (a, b) keeps tabE active with zero documentVersion bump
    const docVersionBefore = useEditorStore.getState().documentVersion;
    useEditorStore.getState().closeTabs([tabA.id, tabB.id]);
    expect(useEditorStore.getState().tabs.map((t) => t.title)).toEqual(["c.md", "d.md", "e.md"]);
    expect(useEditorStore.getState().activeTabId).toBe(tabE.id);
    expect(useEditorStore.getState().documentVersion).toBe(docVersionBefore);
    // Most recently pushed closed tab is b.md, followed by a.md
    expect(
      useEditorStore
        .getState()
        .closedTabs.slice(0, 2)
        .map((r) => r.title),
    ).toEqual(["b.md", "a.md"]);

    // Closing others relative to inactive tabC activates preferred tabC
    useEditorStore.getState().closeTabs([tabD.id, tabE.id], tabC.id);
    expect(useEditorStore.getState().tabs.map((t) => t.title)).toEqual(["c.md"]);
    expect(useEditorStore.getState().activeTabId).toBe(tabC.id);

    // Closing all remaining tabs creates a fresh blank untitled tab
    useEditorStore.getState().closeTabs([tabC.id]);
    expect(useEditorStore.getState().tabs.length).toBe(1);
    expect(useEditorStore.getState().tabs[0].filePath).toBeNull();
    expect(useEditorStore.getState().content).toBe("");
  });

  it("parses, updates, renders, and round-trips Markdown image display width presets cleanly", async () => {
    expect(parseImageWidthPercent("./assets/demo.png")).toBeNull();
    expect(parseImageWidthPercent("./assets/demo.png#w=50%")).toBe(50);
    expect(parseImageWidthPercent("./assets/demo.png#w=75")).toBe(75);
    expect(setImageWidthPercent("./assets/demo.png", 50)).toBe("./assets/demo.png#w=50%");
    expect(setImageWidthPercent("./assets/demo.png#w=50%", 25)).toBe("./assets/demo.png#w=25%");
    expect(setImageWidthPercent("./assets/demo.png#w=25%", null)).toBe("./assets/demo.png");

    expect(isLocalAssetsImageSrc("./assets/img-1.png#w=50%")).toBe(true);
    expect(isLocalAssetsImageSrc("./article.assets/img-2.webp")).toBe(true);
    expect(isLocalAssetsImageSrc("./photos/vacation.png")).toBe(false);
    expect(isLocalAssetsImageSrc("https://example.com/assets/pic.png")).toBe(false);

    const input = "![Chart](./assets/chart.png#w=50%)\n";
    const root = document.createElement("div");
    document.body.appendChild(root);
    const editor = await createMilkdownEditor({
      root,
      defaultValue: input,
      getAssetToken: () => "tok-42",
      getPlatform: () => "windows",
    });

    try {
      const frame = root.querySelector<HTMLElement>(".taut-image-frame");
      const img = root.querySelector<HTMLImageElement>("img.taut-image");
      expect(frame).not.toBeNull();
      expect(img).not.toBeNull();
      expect(frame?.style.width).toBe("50%");
      expect(img?.dataset.widthPercent).toBe("50");
      expect(img?.style.width).toBe("100%");
      expect(img?.getAttribute("src")).toBe("http://taut-img.localhost/tok-42/assets/chart.png");
    } finally {
      await editor.destroy();
      root.remove();
    }

    const { markdown } = await roundtripMarkdown(input, {
      assetToken: "tok-42",
      platform: "windows",
    });
    expect(markdown).toContain("![Chart](./assets/chart.png#w=50%)");
  });
});
