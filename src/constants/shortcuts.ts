import type { TranslationKey } from "@/i18n";

export type ShortcutSpec = string | { default: string; mac: string };

/**
 * Single source of truth for default shortcut bindings shared across
 * global key handlers, Source Mode, Titlebar menus, and Preferences -> Shortcuts.
 */
export const SHORTCUTS = {
  // File & tabs
  newDocument: "{mod}+N",
  newWindow: "{mod}+Shift+N",
  open: "{mod}+O",
  openFolder: "{mod}+Shift+O",
  quickOpen: "{mod}+E",
  closeTab: "{mod}+W",
  reopenClosedTab: "{mod}+Shift+T",
  nextTab: "{mod}+Tab",
  save: "{mod}+S",
  saveAs: "{mod}+Shift+S",
  exportPdf: "{mod}+P",
  preferences: "{mod}+,",

  // Edit & search
  undo: "{mod}+Z",
  redo: { default: "{mod}+Y", mac: "{mod}+Shift+Z" },
  cut: "{mod}+X",
  copy: "{mod}+C",
  copyAsMarkdown: "{mod}+Shift+C",
  paste: "{mod}+V",
  selectAll: "{mod}+A",
  moveBlockUp: { default: "Alt+↑", mac: "⌥+↑" },
  moveBlockDown: { default: "Alt+↓", mac: "⌥+↓" },
  find: "{mod}+F",
  replace: "{mod}+H",
  searchWorkspace: "{mod}+Shift+F",

  // Paragraph
  heading1: "{mod}+1",
  heading2: "{mod}+2",
  heading3: "{mod}+3",
  heading4: "{mod}+4",
  heading5: "{mod}+5",
  heading6: "{mod}+6",
  paragraph: "{mod}+0",
  upgradeHeading: "{mod}+=",
  downgradeHeading: "{mod}+-",
  insertTable: "{mod}+T",
  codeBlock: "{mod}+Shift+K",
  mathBlock: "{mod}+Shift+M",
  blockquote: "{mod}+Shift+Q",
  orderedList: "{mod}+Shift+[",
  bulletList: "{mod}+Shift+]",
  taskList: "{mod}+Shift+X",

  // Format
  bold: "{mod}+B",
  italic: "{mod}+I",
  strikethrough: "Alt+Shift+5",
  inlineCode: "{mod}+Shift+`",
  link: "{mod}+K",
  image: "{mod}+Shift+I",
  clearFormat: "{mod}+\\",

  // View
  sourceMode: "{mod}+/",
  showSidebar: "{mod}+Shift+L",
  showOutline: "{mod}+Shift+1",
  showFileList: "{mod}+Shift+2",
  showFileTree: "{mod}+Shift+3",
} as const satisfies Record<string, ShortcutSpec>;

export type ShortcutId = keyof typeof SHORTCUTS;
export type ShortcutOverrides = Partial<Record<ShortcutId, string>>;

/** Sentinel empty string stored in `shortcutOverrides` when a conflicting binding is cleared. */
export const UNBOUND_SHORTCUT = "";

/** Native OS / editor editing primitives kept non-customizable to prevent breaking clipboard/undo. */
export const SYSTEM_RESERVED_SHORTCUTS: ReadonlySet<ShortcutId> = new Set<ShortcutId>([
  "undo",
  "redo",
  "cut",
  "copy",
  "paste",
  "selectAll",
]);

export const SHORTCUT_IDS = Object.keys(SHORTCUTS) as ShortcutId[];

export function isShortcutId(value: string): value is ShortcutId {
  return value in SHORTCUTS;
}

export function isShortcutCustomizable(id: ShortcutId): boolean {
  return !SYSTEM_RESERVED_SHORTCUTS.has(id);
}

export interface ParsedShortcut {
  mod: boolean;
  alt: boolean;
  shift: boolean;
  /** Canonical key token: `A`-`Z`, `0`-`9`, `F1`-`F12`, `Tab`, `Space`, `↑`/`↓`/`←`/`→`, or punctuation. */
  key: string;
}

const CODE_TO_KEY_TOKEN: Readonly<Record<string, string>> = {
  Tab: "Tab",
  Space: "Space",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Slash: "/",
  Comma: ",",
  Period: ".",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
};

const VALID_PUNCTUATION_KEYS = new Set<string>([
  "/",
  ",",
  ".",
  ";",
  "'",
  "[",
  "]",
  "\\",
  "`",
  "-",
  "=",
  "Tab",
  "Space",
  "↑",
  "↓",
  "←",
  "→",
]);

function normalizeKeyToken(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const upper = trimmed.toUpperCase();

  if (/^[A-Z0-9]$/.test(upper)) {
    return upper;
  }
  if (/^F([1-9]|1[0-2])$/.test(upper)) {
    return upper;
  }
  if (upper === "TAB") return "Tab";
  if (upper === "SPACE") return "Space";
  if (upper === "ARROWUP" || upper === "UP" || trimmed === "↑") return "↑";
  if (upper === "ARROWDOWN" || upper === "DOWN" || trimmed === "↓") return "↓";
  if (upper === "ARROWLEFT" || upper === "LEFT" || trimmed === "←") return "←";
  if (upper === "ARROWRIGHT" || upper === "RIGHT" || trimmed === "→") return "→";
  if (VALID_PUNCTUATION_KEYS.has(trimmed)) {
    return trimmed;
  }
  return null;
}

function isFunctionKeyToken(key: string): boolean {
  return /^F([1-9]|1[0-2])$/.test(key);
}

export function formatParsedShortcutTemplate(parsed: ParsedShortcut): string {
  const parts: string[] = [];
  if (parsed.mod) parts.push("{mod}");
  if (parsed.alt) parts.push("Alt");
  if (parsed.shift) parts.push("Shift");
  parts.push(parsed.key);
  return parts.join("+");
}

/**
 * Parses a shortcut template string (e.g. `"{mod}+Shift+K"`, `"Alt+↑"`, `"⌥+↑"`)
 * into a structured canonical representation. Rejects bare non-function keys without modifiers.
 */
export function parseShortcutBinding(template: string): ParsedShortcut | null {
  const trimmed = template.trim();
  if (!trimmed) return null;

  const rawParts = trimmed.split("+").filter((part) => part.length > 0);
  if (rawParts.length === 0) return null;

  let mod = false;
  let alt = false;
  let shift = false;
  let key: string | null = null;

  for (const part of rawParts) {
    const lower = part.trim().toLowerCase();
    if (
      lower === "{mod}" ||
      lower === "mod" ||
      lower === "ctrl" ||
      lower === "cmd" ||
      part === "⌘"
    ) {
      mod = true;
    } else if (lower === "alt" || lower === "option" || part === "⌥") {
      alt = true;
    } else if (lower === "shift" || part === "⇧") {
      shift = true;
    } else {
      if (key !== null) {
        return null;
      }
      key = normalizeKeyToken(part);
      if (!key) {
        return null;
      }
    }
  }

  if (!key) return null;
  if (!mod && !alt && !isFunctionKeyToken(key)) {
    return null;
  }

  return { mod, alt, shift, key };
}

export function normalizeShortcutTemplate(raw: string): string | null {
  const parsed = parseShortcutBinding(raw);
  return parsed ? formatParsedShortcutTemplate(parsed) : null;
}

function keyTokenFromKeyboardEvent(event: KeyboardEvent): string | null {
  const code = event.code;
  if (code) {
    if (/^Key[A-Z]$/.test(code)) {
      return code.slice(3);
    }
    if (/^Digit[0-9]$/.test(code)) {
      return code.slice(5);
    }
    if (/^F([1-9]|1[0-2])$/.test(code)) {
      return code;
    }
    if (code in CODE_TO_KEY_TOKEN) {
      return CODE_TO_KEY_TOKEN[code];
    }
  }
  return normalizeKeyToken(event.key);
}

/**
 * Converts a live keyboard event during shortcut recording into a canonical template string
 * (e.g. `"{mod}+Shift+B"`). Returns `null` for lone modifier presses or bare non-function keys.
 */
export function captureShortcutFromKeyboardEvent(event: KeyboardEvent): string | null {
  if (
    event.key === "Control" ||
    event.key === "Shift" ||
    event.key === "Alt" ||
    event.key === "Meta" ||
    event.key === "Escape"
  ) {
    return null;
  }

  const key = keyTokenFromKeyboardEvent(event);
  if (!key) return null;

  const mod = event.ctrlKey || event.metaKey;
  const alt = event.altKey;
  const shift = event.shiftKey;

  if (!mod && !alt && !isFunctionKeyToken(key)) {
    return null;
  }

  return formatParsedShortcutTemplate({ mod, alt, shift, key });
}

export function getDefaultShortcutTemplate(id: ShortcutId, isMac: boolean): string {
  const spec: ShortcutSpec = SHORTCUTS[id];
  return typeof spec === "string" ? spec : isMac ? spec.mac : spec.default;
}

export function getEffectiveShortcutTemplate(
  id: ShortcutId,
  isMac: boolean,
  overrides?: ShortcutOverrides,
): string {
  if (overrides && isShortcutCustomizable(id) && id in overrides) {
    const custom = overrides[id];
    if (custom === UNBOUND_SHORTCUT) {
      return UNBOUND_SHORTCUT;
    }
    if (typeof custom === "string") {
      const normalized = normalizeShortcutTemplate(custom);
      if (normalized) {
        return normalized;
      }
    }
  }
  return getDefaultShortcutTemplate(id, isMac);
}

export function formatShortcutTemplate(template: string, isMac: boolean): string {
  if (!template) return "";
  const formatted = template.replace("{mod}", isMac ? "⌘" : "Ctrl");
  return isMac ? formatted.replace(/\bAlt\+/g, "⌥+") : formatted;
}

export function formatShortcut(
  id: ShortcutId,
  isMac: boolean,
  overrides?: ShortcutOverrides,
): string {
  const template = getEffectiveShortcutTemplate(id, isMac, overrides);
  return formatShortcutTemplate(template, isMac);
}

export function matchShortcutEvent(event: KeyboardEvent, template: string): boolean {
  const parsed = parseShortcutBinding(template);
  if (!parsed) return false;

  const mod = event.ctrlKey || event.metaKey;
  if (mod !== parsed.mod || event.altKey !== parsed.alt || event.shiftKey !== parsed.shift) {
    return false;
  }

  const eventKey = keyTokenFromKeyboardEvent(event);
  return eventKey === parsed.key;
}

/**
 * Checks whether `candidateTemplate` conflicts with any other active shortcut
 * (including system-reserved shortcuts such as Copy / Paste / Undo).
 */
export function findShortcutConflict(
  targetId: ShortcutId,
  candidateTemplate: string,
  isMac: boolean,
  overrides?: ShortcutOverrides,
): ShortcutId | null {
  const normalizedCandidate = normalizeShortcutTemplate(candidateTemplate);
  if (!normalizedCandidate) return null;

  for (const otherId of SHORTCUT_IDS) {
    if (otherId === targetId) continue;
    const otherTemplate = getEffectiveShortcutTemplate(otherId, isMac, overrides);
    if (!otherTemplate) continue;
    const otherNormalized = normalizeShortcutTemplate(otherTemplate);
    if (otherNormalized === normalizedCandidate) {
      return otherId;
    }
  }
  return null;
}

/**
 * Sanitizes an untrusted persisted `shortcutOverrides` record, keeping only valid customizable keys.
 */
export function sanitizeShortcutOverrides(raw: unknown): ShortcutOverrides {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const clean: ShortcutOverrides = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isShortcutId(key) || !isShortcutCustomizable(key) || typeof value !== "string") {
      continue;
    }
    if (value === UNBOUND_SHORTCUT) {
      clean[key] = UNBOUND_SHORTCUT;
      continue;
    }
    const normalized = normalizeShortcutTemplate(value);
    if (normalized) {
      clean[key] = normalized;
    }
  }
  return clean;
}

export interface ShortcutGroup {
  titleKey: TranslationKey;
  items: readonly { labelKey: TranslationKey; shortcutId: ShortcutId }[];
}

export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    titleKey: "shortcuts.groupFile",
    items: [
      { labelKey: "menu.newDocument", shortcutId: "newDocument" },
      { labelKey: "menu.newWindow", shortcutId: "newWindow" },
      { labelKey: "menu.open", shortcutId: "open" },
      { labelKey: "menu.openFolder", shortcutId: "openFolder" },
      { labelKey: "menu.quickOpen", shortcutId: "quickOpen" },
      { labelKey: "tabs.closeTab", shortcutId: "closeTab" },
      { labelKey: "tabs.reopenClosedTab", shortcutId: "reopenClosedTab" },
      { labelKey: "tabs.nextTab", shortcutId: "nextTab" },
      { labelKey: "menu.save", shortcutId: "save" },
      { labelKey: "menu.saveAs", shortcutId: "saveAs" },
      { labelKey: "menu.print", shortcutId: "exportPdf" },
      { labelKey: "menu.preferences", shortcutId: "preferences" },
    ],
  },
  {
    titleKey: "shortcuts.groupEdit",
    items: [
      { labelKey: "menu.undo", shortcutId: "undo" },
      { labelKey: "menu.redo", shortcutId: "redo" },
      { labelKey: "menu.copyAsMarkdown", shortcutId: "copyAsMarkdown" },
      { labelKey: "menu.moveBlockUp", shortcutId: "moveBlockUp" },
      { labelKey: "menu.moveBlockDown", shortcutId: "moveBlockDown" },
      { labelKey: "menu.find", shortcutId: "find" },
      { labelKey: "menu.replace", shortcutId: "replace" },
      { labelKey: "menu.searchWorkspace", shortcutId: "searchWorkspace" },
    ],
  },
  {
    titleKey: "shortcuts.groupParagraph",
    items: [
      { labelKey: "menu.heading1", shortcutId: "heading1" },
      { labelKey: "menu.heading2", shortcutId: "heading2" },
      { labelKey: "menu.heading3", shortcutId: "heading3" },
      { labelKey: "menu.heading4", shortcutId: "heading4" },
      { labelKey: "menu.heading5", shortcutId: "heading5" },
      { labelKey: "menu.heading6", shortcutId: "heading6" },
      { labelKey: "menu.paragraph", shortcutId: "paragraph" },
      { labelKey: "menu.upgradeHeading", shortcutId: "upgradeHeading" },
      { labelKey: "menu.downgradeHeading", shortcutId: "downgradeHeading" },
      { labelKey: "menu.insertTable", shortcutId: "insertTable" },
      { labelKey: "menu.codeBlock", shortcutId: "codeBlock" },
      { labelKey: "menu.mathBlock", shortcutId: "mathBlock" },
      { labelKey: "menu.blockquote", shortcutId: "blockquote" },
      { labelKey: "menu.orderedList", shortcutId: "orderedList" },
      { labelKey: "menu.bulletList", shortcutId: "bulletList" },
      { labelKey: "menu.taskList", shortcutId: "taskList" },
    ],
  },
  {
    titleKey: "shortcuts.groupFormat",
    items: [
      { labelKey: "menu.bold", shortcutId: "bold" },
      { labelKey: "menu.italic", shortcutId: "italic" },
      { labelKey: "menu.strikethrough", shortcutId: "strikethrough" },
      { labelKey: "menu.inlineCode", shortcutId: "inlineCode" },
      { labelKey: "menu.link", shortcutId: "link" },
      { labelKey: "menu.image", shortcutId: "image" },
      { labelKey: "menu.clearFormat", shortcutId: "clearFormat" },
    ],
  },
  {
    titleKey: "shortcuts.groupView",
    items: [
      { labelKey: "menu.sourceMode", shortcutId: "sourceMode" },
      { labelKey: "menu.showSidebar", shortcutId: "showSidebar" },
      { labelKey: "menu.showOutline", shortcutId: "showOutline" },
      { labelKey: "menu.showFileList", shortcutId: "showFileList" },
      { labelKey: "menu.showFileTree", shortcutId: "showFileTree" },
    ],
  },
];

export const SHORTCUT_LABEL_KEYS: Readonly<Record<ShortcutId, TranslationKey>> = {
  newDocument: "menu.newDocument",
  newWindow: "menu.newWindow",
  open: "menu.open",
  openFolder: "menu.openFolder",
  quickOpen: "menu.quickOpen",
  closeTab: "tabs.closeTab",
  reopenClosedTab: "tabs.reopenClosedTab",
  nextTab: "tabs.nextTab",
  save: "menu.save",
  saveAs: "menu.saveAs",
  exportPdf: "menu.print",
  preferences: "menu.preferences",
  undo: "menu.undo",
  redo: "menu.redo",
  cut: "menu.cut",
  copy: "menu.copy",
  copyAsMarkdown: "menu.copyAsMarkdown",
  paste: "menu.paste",
  selectAll: "menu.selectAll",
  moveBlockUp: "menu.moveBlockUp",
  moveBlockDown: "menu.moveBlockDown",
  find: "menu.find",
  replace: "menu.replace",
  searchWorkspace: "menu.searchWorkspace",
  heading1: "menu.heading1",
  heading2: "menu.heading2",
  heading3: "menu.heading3",
  heading4: "menu.heading4",
  heading5: "menu.heading5",
  heading6: "menu.heading6",
  paragraph: "menu.paragraph",
  upgradeHeading: "menu.upgradeHeading",
  downgradeHeading: "menu.downgradeHeading",
  insertTable: "menu.insertTable",
  codeBlock: "menu.codeBlock",
  mathBlock: "menu.mathBlock",
  blockquote: "menu.blockquote",
  orderedList: "menu.orderedList",
  bulletList: "menu.bulletList",
  taskList: "menu.taskList",
  bold: "menu.bold",
  italic: "menu.italic",
  strikethrough: "menu.strikethrough",
  inlineCode: "menu.inlineCode",
  link: "menu.link",
  image: "menu.image",
  clearFormat: "menu.clearFormat",
  sourceMode: "menu.sourceMode",
  showSidebar: "menu.showSidebar",
  showOutline: "menu.showOutline",
  showFileList: "menu.showFileList",
  showFileTree: "menu.showFileTree",
};
