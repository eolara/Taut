import {
  defaultValueCtx,
  Editor,
  preserveSourceCtx,
  remarkStringifyOptionsCtx,
  rootCtx,
} from "@milkdown/kit/core";
import { history } from "@milkdown/kit/plugin/history";
import { listener, listenerCtx } from "@milkdown/kit/plugin/listener";
import { codeBlockSchema, commonmark, inlineCodeAttr } from "@milkdown/kit/preset/commonmark";
import {
  extendListItemSchemaForTask,
  gfm,
  remarkGFMPlugin,
  taskCheckboxPlugin,
} from "@milkdown/kit/preset/gfm";
import { getMarkdown } from "@milkdown/kit/utils";
import type { Platform } from "@/services/asset-url";
import { autoPairPlugin } from "./autoPairPlugin";
import { calloutPlugin } from "./calloutPlugin";
import { cjkEmphasisPlugin } from "./cjkEmphasisPlugin";
import { codeBlockViewPlugin } from "./codeBlockView";
import { editorErgonomicsPlugin } from "./ergonomicsPlugin";
import { focusBlockPlugin } from "./focusBlockPlugin";
import { frontmatterPlugins } from "./frontmatter";
import { highlightPlugins } from "./highlightPlugin";
import { createImageProxyPlugin, emptyImageInputPlugin } from "./imageNodeView";
import { createImagePastePlugin } from "./imagePastePlugin";
import { imeSafePlugin } from "./imeSafeRules";
import { inlineRevealPlugin } from "./inlineRevealPlugin";
import { mathPlugins } from "./mathPlugin";
import { createRawHtmlViewPlugin } from "./rawHtmlView";
import { searchHighlightPlugin } from "./searchHighlightPlugin";
import { smartPastePlugin } from "./smartPastePlugin";
import { subSupPlugins } from "./subSupPlugin";
import { tocPlugins } from "./tocPlugin";

const codeBlockMetaPlugin = codeBlockSchema.extendSchema((prev) => (ctx) => {
  const base = prev(ctx);
  return {
    ...base,
    attrs: {
      ...base.attrs,
      meta: { default: "", validate: "string" },
    },
    parseDOM: [
      {
        tag: "pre",
        preserveWhitespace: "full" as const,
        getAttrs: (dom) => {
          if (!(dom instanceof HTMLElement)) return {};
          return {
            language: dom.dataset.language ?? "",
            meta: dom.dataset.meta ?? "",
          };
        },
      },
    ],
    toDOM: (node) => {
      const language = typeof node.attrs.language === "string" ? node.attrs.language : "";
      const meta = typeof node.attrs.meta === "string" ? node.attrs.meta : "";
      const attrs: Record<string, string> = {};
      if (language) attrs["data-language"] = language;
      if (meta) attrs["data-meta"] = meta;
      return ["pre", attrs, ["code", 0]];
    },
    parseMarkdown: {
      match: ({ type }) => type === "code",
      runner: (state, node, type) => {
        const language = typeof node.lang === "string" ? node.lang : "";
        const meta = typeof node.meta === "string" ? node.meta : "";
        const value = typeof node.value === "string" ? node.value : "";
        state.openNode(type, { language, meta });
        if (value) state.addText(value);
        state.closeNode();
      },
    },
    toMarkdown: {
      match: (node) => node.type.name === "code_block",
      runner: (state, node) => {
        const lang = typeof node.attrs.language === "string" ? node.attrs.language : "";
        const meta =
          typeof node.attrs.meta === "string" && node.attrs.meta.length > 0
            ? node.attrs.meta
            : null;
        state.addNode("code", undefined, node.textContent || "", {
          lang: lang || null,
          ...(meta ? { meta } : {}),
        });
      },
    },
  };
});

/**
 * Keeps newly typed and indented list items tight (`spread: false`) by default
 * so nesting `- item` -> `Tab` -> `sub-item` does not serialize spurious blank lines,
 * while preserving `spread: true` on existing loose lists parsed from disk.
 *
 * Must extend `extendListItemSchemaForTask` (and register AFTER `.use(gfm)`) because
 * Milkdown's `extendSchema` replaces the schema from its base rather than chaining
 * across sibling extensions; extending the GFM task schema preserves `checked` boxes
 * while overriding the default `spread` attribute to `false`.
 */
const tightListItemPlugin = extendListItemSchemaForTask.extendSchema((prev) => (ctx) => {
  const base = prev(ctx);
  return {
    ...base,
    attrs: {
      ...base.attrs,
      spread: {
        default: false,
        validate: "boolean",
      },
    },
    parseMarkdown: {
      ...base.parseMarkdown,
      runner: (state, node, type) => {
        const normalizedNode = {
          ...node,
          spread: Boolean((node as { spread?: boolean }).spread),
        };
        base.parseMarkdown.runner(state, normalizedNode, type);
      },
    },
  };
});

export interface CreateMilkdownEditorOptions {
  root: HTMLElement;
  defaultValue: string;
  getAssetToken: () => string | null;
  getRootAssetToken?: () => string | null;
  getPlatform: () => Platform;
  onSaveImage?: (bytes: number[], ext: string, alt: string) => Promise<string | null>;
  onChange?: (markdown: string) => void;
}

export async function createMilkdownEditor(options: CreateMilkdownEditorOptions): Promise<Editor> {
  const editor = Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, options.root);
      ctx.set(defaultValueCtx, options.defaultValue);
      ctx.set(preserveSourceCtx, true);
      ctx.set(inlineCodeAttr.key, () => ({ spellcheck: "false" }));
      ctx.set(remarkGFMPlugin.options.key, { singleTilde: false });
      ctx.set(remarkStringifyOptionsCtx, {
        bullet: "-",
        emphasis: "*",
        strong: "*",
        fence: "`",
        fences: true,
        rule: "-",
      });

      if (options.onChange) {
        const handleChange = options.onChange;
        ctx.get(listenerCtx).markdownUpdated((_ctx, markdown, prevMarkdown) => {
          if (markdown !== prevMarkdown) {
            handleChange(markdown);
          }
        });
      }
    })
    .use(commonmark)
    .use(codeBlockMetaPlugin)
    .use(gfm)
    .use(cjkEmphasisPlugin)
    .use(tightListItemPlugin)
    .use(taskCheckboxPlugin)
    .use(history)
    .use(listener)
    .use(frontmatterPlugins)
    .use(mathPlugins)
    .use(highlightPlugins)
    .use(subSupPlugins)
    .use(tocPlugins)
    .use(calloutPlugin)
    .use(focusBlockPlugin)
    .use(searchHighlightPlugin)
    .use(editorErgonomicsPlugin)
    .use(smartPastePlugin)
    .use(emptyImageInputPlugin)
    .use(autoPairPlugin)
    .use(imeSafePlugin)
    .use(inlineRevealPlugin)
    .use(
      createRawHtmlViewPlugin({
        getAssetToken: options.getAssetToken,
        getRootAssetToken: options.getRootAssetToken,
        getPlatform: options.getPlatform,
      }),
    )
    .use(codeBlockViewPlugin)
    .use(
      createImageProxyPlugin({
        getAssetToken: options.getAssetToken,
        getRootAssetToken: options.getRootAssetToken,
        getPlatform: options.getPlatform,
        onSaveImage: options.onSaveImage,
      }),
    );

  if (options.onSaveImage) {
    editor.use(createImagePastePlugin({ onSaveImage: options.onSaveImage }));
  }

  return editor.create();
}

export async function roundtripMarkdown(
  markdown: string,
  options?: { assetToken?: string | null; platform?: Platform },
): Promise<{ markdown: string; root: HTMLDivElement }> {
  const root = document.createElement("div");
  document.body.appendChild(root);

  const editor = await createMilkdownEditor({
    root,
    defaultValue: markdown,
    getAssetToken: () => options?.assetToken ?? null,
    getPlatform: () => options?.platform ?? "web",
  });

  try {
    const serialized = editor.action(getMarkdown());
    return { markdown: serialized, root };
  } finally {
    await editor.destroy();
    root.remove();
  }
}
