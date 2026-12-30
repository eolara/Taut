import { $node, $remark } from "@milkdown/kit/utils";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import remarkFrontmatter from "remark-frontmatter";

const TYPORA_ROOT_URL_LINE_RE = /^\s*typora-root-url\s*:\s*(.+?)\s*$/i;

/**
 * Extracts the `typora-root-url` directive from a document's leading YAML Frontmatter
 * block (e.g. `typora-root-url: ../public` or `typora-root-url: "./static"`).
 * Returns `null` when absent, empty, or malformed.
 */
export function extractTyporaRootUrl(markdown: string): string | null {
  const cleaned = markdown.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  if (!cleaned.startsWith("---\n") && cleaned !== "---") {
    return null;
  }

  const lines = cleaned.split("\n");
  for (let i = 1; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed === "---" || trimmed === "...") {
      break;
    }
    const match = TYPORA_ROOT_URL_LINE_RE.exec(lines[i]);
    if (!match) continue;

    let raw = match[1].trim();
    if (
      (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) ||
      (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2)
    ) {
      raw = raw.slice(1, -1).trim();
    } else {
      // Strip trailing unquoted YAML comment (e.g. `../public # site root`)
      raw = raw.replace(/\s+#.*$/, "").trim();
    }

    return raw.length > 0 ? raw : null;
  }

  return null;
}

export const remarkFrontmatterPlugin = $remark(
  "remarkFrontmatter",
  () =>
    remarkFrontmatter as unknown as Parameters<typeof $remark>[1] extends (
      ...args: never[]
    ) => infer R
      ? R
      : never,
  ["yaml"],
);

export const frontmatterSchema = $node("frontmatter", () => ({
  content: "text*",
  marks: "",
  group: "block",
  code: true,
  defining: true,
  isolating: true,
  parseDOM: [
    {
      tag: 'pre[data-type="frontmatter"]',
      preserveWhitespace: "full" as const,
    },
  ],
  toDOM: () => ["pre", { "data-type": "frontmatter", spellcheck: "false" }, 0],
  parseMarkdown: {
    match: (node) => node.type === "yaml",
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
    match: (node) => node.type.name === "frontmatter",
    runner: (state, node) => {
      state.addNode("yaml", undefined, node.textContent);
    },
  },
}));

export const frontmatterPlugins: MilkdownPlugin[] = [
  remarkFrontmatterPlugin.options,
  remarkFrontmatterPlugin.plugin,
  frontmatterSchema,
];
