import type { EditorCommandId } from "@/components/editor/editor-commands";
import type { TranslationKey } from "@/i18n";

export type SlashIconKey =
  | "h1"
  | "h2"
  | "h3"
  | "table"
  | "code"
  | "math"
  | "mermaid"
  | "callout"
  | "bullet"
  | "ordered"
  | "task"
  | "quote"
  | "toc"
  | "hr"
  | "image";

export interface SlashCommandItem {
  id: string;
  commandId: EditorCommandId;
  icon: SlashIconKey;
  labelKey: TranslationKey;
  descKey: TranslationKey;
  keywords: readonly string[];
}

export const SLASH_COMMANDS: readonly SlashCommandItem[] = [
  {
    id: "heading1",
    commandId: "paragraph.heading1",
    icon: "h1",
    labelKey: "menu.heading1",
    descKey: "slash.descHeading1",
    keywords: ["h1", "#", "heading", "title", "biaoti", "标题", "一级标题"],
  },
  {
    id: "heading2",
    commandId: "paragraph.heading2",
    icon: "h2",
    labelKey: "menu.heading2",
    descKey: "slash.descHeading2",
    keywords: ["h2", "##", "heading", "subtitle", "biaoti", "标题", "二级标题"],
  },
  {
    id: "heading3",
    commandId: "paragraph.heading3",
    icon: "h3",
    labelKey: "menu.heading3",
    descKey: "slash.descHeading3",
    keywords: ["h3", "###", "heading", "biaoti", "标题", "三级标题"],
  },
  {
    id: "table",
    commandId: "paragraph.table",
    icon: "table",
    labelKey: "menu.insertTable",
    descKey: "slash.descTable",
    keywords: ["table", "grid", "sheet", "biaoge", "表格"],
  },
  {
    id: "codeBlock",
    commandId: "paragraph.codeBlock",
    icon: "code",
    labelKey: "menu.codeBlock",
    descKey: "slash.descCodeBlock",
    keywords: ["code", "fence", "snippet", "daima", "代码", "代码块"],
  },
  {
    id: "mathBlock",
    commandId: "paragraph.mathBlock",
    icon: "math",
    labelKey: "menu.mathBlock",
    descKey: "slash.descMathBlock",
    keywords: ["math", "latex", "katex", "formula", "equation", "gongshi", "公式", "数学"],
  },
  {
    id: "mermaid",
    commandId: "paragraph.mermaid",
    icon: "mermaid",
    labelKey: "menu.mermaid",
    descKey: "slash.descMermaid",
    keywords: ["mermaid", "diagram", "flowchart", "chart", "tubiao", "图表", "流程图"],
  },
  {
    id: "callout",
    commandId: "paragraph.callout",
    icon: "callout",
    labelKey: "menu.callout",
    descKey: "slash.descCallout",
    keywords: ["callout", "alert", "note", "tip", "warning", "tishi", "提示", "提示块"],
  },
  {
    id: "bulletList",
    commandId: "paragraph.bulletList",
    icon: "bullet",
    labelKey: "menu.bulletList",
    descKey: "slash.descBulletList",
    keywords: ["ul", "bullet", "list", "liebiao", "无序列表", "列表"],
  },
  {
    id: "orderedList",
    commandId: "paragraph.orderedList",
    icon: "ordered",
    labelKey: "menu.orderedList",
    descKey: "slash.descOrderedList",
    keywords: ["ol", "ordered", "number", "list", "liebiao", "有序列表", "编号"],
  },
  {
    id: "taskList",
    commandId: "paragraph.taskList",
    icon: "task",
    labelKey: "menu.taskList",
    descKey: "slash.descTaskList",
    keywords: ["todo", "task", "checkbox", "check", "renwu", "daiban", "任务", "待办"],
  },
  {
    id: "blockquote",
    commandId: "paragraph.blockquote",
    icon: "quote",
    labelKey: "menu.blockquote",
    descKey: "slash.descBlockquote",
    keywords: ["quote", "blockquote", "yinyong", "引用"],
  },
  {
    id: "toc",
    commandId: "paragraph.toc",
    icon: "toc",
    labelKey: "menu.toc",
    descKey: "slash.descToc",
    keywords: ["toc", "outline", "contents", "mulu", "目录"],
  },
  {
    id: "hr",
    commandId: "paragraph.hr",
    icon: "hr",
    labelKey: "menu.horizontalRule",
    descKey: "slash.descHr",
    keywords: ["hr", "divider", "line", "rule", "fengexian", "分割线"],
  },
  {
    id: "image",
    commandId: "format.image",
    icon: "image",
    labelKey: "menu.image",
    descKey: "slash.descImage",
    keywords: ["image", "img", "photo", "picture", "tupian", "图片"],
  },
];

export function filterSlashCommands(
  query: string,
  translateLabel: (key: TranslationKey) => string,
): SlashCommandItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return [...SLASH_COMMANDS];
  }

  const primaryPrefix: SlashCommandItem[] = [];
  const keywordPrefix: SlashCommandItem[] = [];
  const substringMatches: SlashCommandItem[] = [];

  for (const item of SLASH_COMMANDS) {
    const label = translateLabel(item.labelKey).toLowerCase();
    const desc = translateLabel(item.descKey).toLowerCase();
    if (item.id.toLowerCase().startsWith(needle) || label.startsWith(needle)) {
      primaryPrefix.push(item);
      continue;
    }
    if (item.keywords.some((kw) => kw.toLowerCase().startsWith(needle))) {
      keywordPrefix.push(item);
      continue;
    }
    if (
      label.includes(needle) ||
      desc.includes(needle) ||
      item.keywords.some((kw) => kw.toLowerCase().includes(needle))
    ) {
      substringMatches.push(item);
    }
  }

  return [...primaryPrefix, ...keywordPrefix, ...substringMatches];
}
