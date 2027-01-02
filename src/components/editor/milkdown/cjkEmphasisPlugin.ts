import { $remark } from "@milkdown/kit/utils";

const STAR_CODE = 42; // '*'
const UNDERSCORE_CODE = 95; // '_'
const UNICODE_PUNCT_OR_SYMBOL_RE = /[\p{P}\p{S}]/u;

/**
 * Returns `true` for CJK ideographs, Kana, Hangul, and CJK / fullwidth punctuation
 * (excluding ideographic space U+3000 which must behave as whitespace).
 */
export function isCjkOrFullwidthCode(code: number | null | undefined): boolean {
  if (code === null || code === undefined || code < 0x2010) return false;
  return (
    (code >= 0x3001 && code <= 0x9fff) || // CJK punct, Hiragana, Katakana, Bopomofo, Unified Ideographs
    (code >= 0xac00 && code <= 0xd7af) || // Hangul Syllables
    (code >= 0xf900 && code <= 0xfaff) || // CJK Compatibility Ideographs
    (code >= 0xfe30 && code <= 0xfe6f) || // CJK Compatibility Forms
    (code >= 0xff01 && code <= 0xffef) || // Fullwidth Forms
    (code >= 0x20000 && code <= 0x2fa1f) // CJK Extension B-F
  );
}

/**
 * Classifies a Unicode code point following CommonMark 0.31 attention flanking categories:
 * - `1`: whitespace or EOF
 * - `2`: Unicode punctuation or symbol
 * - `undefined`: regular letter/digit/ideograph
 */
function classifyFlankingCode(code: number | null): 1 | 2 | undefined {
  if (
    code === null ||
    code < 0 ||
    code === 32 ||
    code === 9 ||
    code === 10 ||
    code === 13 ||
    code === 160 ||
    code === 0x3000
  ) {
    return 1;
  }
  const ch = String.fromCodePoint(code);
  if (/\s/.test(ch)) return 1;
  if (UNICODE_PUNCT_OR_SYMBOL_RE.test(ch)) return 2;
  return undefined;
}

interface MicromarkAttentionToken {
  type: string;
  _open?: boolean;
  _close?: boolean;
}

interface MicromarkEffects {
  enter: (type: string) => MicromarkAttentionToken;
  exit: (type: string) => MicromarkAttentionToken;
  consume: (code: number) => void;
}

type MicromarkState = (code: number | null) => MicromarkState | undefined;

interface MicromarkConstructLike {
  name?: string;
  resolveAll?: (events: unknown[], context: MicromarkTokenizeContext) => unknown[];
}

interface MicromarkTokenizeContext {
  previous: number | null;
  parser: {
    constructs: {
      attentionMarkers: {
        null?: number[];
      };
      insideSpan: {
        null?: MicromarkConstructLike[];
      };
      text: Record<number, MicromarkConstructLike[] | undefined>;
    };
  };
}

/**
 * Micromark text tokenizer for `*` runs extending CommonMark 0.31 flanking rules
 * so `*` / `**` adjacent to CJK characters and fullwidth/Unicode punctuation
 * (e.g. `测试**「引号」**文本`, `测试**（说明）**后文`, `参考*《书名》*一节`)
 * opens and closes cleanly while leaving `_` (`foo_bar_baz`) untouched.
 */
function createCjkStarAttentionExtension() {
  const tokenize = function (
    this: MicromarkTokenizeContext,
    effects: MicromarkEffects,
    ok: MicromarkState,
  ): MicromarkState {
    const attentionMarkers = this.parser.constructs.attentionMarkers.null ?? [];
    const previous = this.previous;
    const before = classifyFlankingCode(previous);
    const beforeCjk = isCjkOrFullwidthCode(previous);

    const start: MicromarkState = (code) => {
      effects.enter("attentionSequence");
      return inside(code);
    };

    const inside: MicromarkState = (code) => {
      if (code === STAR_CODE) {
        effects.consume(code);
        return inside;
      }

      const token = effects.exit("attentionSequence");
      const after = classifyFlankingCode(code);
      const afterCjk = isCjkOrFullwidthCode(code);

      const open =
        !after ||
        (after === 2 && (Boolean(before) || beforeCjk || afterCjk)) ||
        (code !== null &&
          attentionMarkers.includes(code) &&
          code !== STAR_CODE &&
          code !== UNDERSCORE_CODE);

      const close =
        !before ||
        (before === 2 && (Boolean(after) || afterCjk || beforeCjk)) ||
        (previous !== null &&
          attentionMarkers.includes(previous) &&
          previous !== STAR_CODE &&
          previous !== UNDERSCORE_CODE);

      token._open = Boolean(open);
      token._close = Boolean(close);
      return ok(code);
    };

    return start;
  };

  const resolveAll = (events: unknown[], context: MicromarkTokenizeContext): unknown[] => {
    const insideList = context.parser.constructs.insideSpan.null ?? [];
    const textStarList = context.parser.constructs.text[STAR_CODE] ?? [];
    const coreAttention = [...insideList, ...textStarList].find(
      (construct) => construct.name === "attention" && typeof construct.resolveAll === "function",
    );
    return coreAttention?.resolveAll ? coreAttention.resolveAll(events, context) : events;
  };

  const construct = {
    name: "cjkStarAttention",
    tokenize,
    resolveAll,
  };

  return {
    text: {
      [STAR_CODE]: construct,
    },
    insideSpan: {
      null: [construct],
    },
  };
}

function decodeHexCodePoint(hex: string): { codePoint: number; char: string } | null {
  const codePoint = Number.parseInt(hex, 16);
  if (!Number.isFinite(codePoint) || codePoint < 0x20 || codePoint > 0x10ffff) {
    return null;
  }
  return { codePoint, char: String.fromCodePoint(codePoint) };
}

function unescapeCjkSegment(segment: string): string {
  if (!segment.includes("&#x")) return segment;

  // 1. Character reference immediately before opening `*` / `**` adjacent to CJK/fullwidth text.
  let out = segment.replace(
    /((?:^|[^\\])(?:\\\\)*)&#x([0-9a-fA-F]+);(\*+)(.)/gu,
    (full, prefix: string, hex: string, stars: string, afterChar: string) => {
      const decoded = decodeHexCodePoint(hex);
      if (!decoded) return full;
      const afterCode = afterChar.codePointAt(0);
      if (isCjkOrFullwidthCode(decoded.codePoint) || isCjkOrFullwidthCode(afterCode)) {
        return `${prefix}${decoded.char}${stars}${afterChar}`;
      }
      return full;
    },
  );

  // 2. Character reference immediately after closing `*` / `**` adjacent to CJK/fullwidth text.
  out = out.replace(
    /(.)(\*+)&#x([0-9a-fA-F]+);/gu,
    (full, beforeChar: string, stars: string, hex: string) => {
      const decoded = decodeHexCodePoint(hex);
      if (!decoded) return full;
      const beforeCode = beforeChar.codePointAt(0);
      if (isCjkOrFullwidthCode(beforeCode) || isCjkOrFullwidthCode(decoded.codePoint)) {
        return `${beforeChar}${stars}${decoded.char}`;
      }
      return full;
    },
  );

  return out;
}

/**
 * Decodes `mdast-util-to-markdown`'s `&#xXXXX;` character references emitted next to
 * `*`/`**` markers at CJK boundaries while strictly preserving inline backtick code spans
 * and literal escaped `\&` text.
 */
export function unescapeCjkEmphasisReferences(value: string): string {
  if (!value.includes("&#x")) return value;

  let result = "";
  let pos = 0;
  let plainStart = 0;
  const len = value.length;

  while (pos < len) {
    const ch = value[pos];
    if (ch === "\\") {
      pos += 2;
      continue;
    }
    if (ch === "`") {
      let tickEnd = pos;
      while (tickEnd < len && value[tickEnd] === "`") {
        tickEnd += 1;
      }
      const tickCount = tickEnd - pos;
      // Scan forward for a matching closing backtick run of exact length `tickCount`.
      let search = tickEnd;
      let closeEnd = -1;
      while (search < len) {
        if (value[search] === "`") {
          let runEnd = search;
          while (runEnd < len && value[runEnd] === "`") {
            runEnd += 1;
          }
          if (runEnd - search === tickCount) {
            closeEnd = runEnd;
            break;
          }
          search = runEnd;
          continue;
        }
        search += 1;
      }
      if (closeEnd !== -1) {
        if (pos > plainStart) {
          result += unescapeCjkSegment(value.slice(plainStart, pos));
        }
        // Preserve inline code span verbatim.
        result += value.slice(pos, closeEnd);
        pos = closeEnd;
        plainStart = pos;
        continue;
      }
      pos = tickEnd;
      continue;
    }
    pos += 1;
  }

  if (plainStart < len) {
    result += unescapeCjkSegment(value.slice(plainStart));
  }
  return result;
}

interface ToMarkdownState {
  containerFlow: (node: unknown, info: unknown) => string;
  containerPhrasing: (node: unknown, info: unknown) => string;
}

type ToMarkdownHandle = (
  node: unknown,
  parent: unknown,
  state: ToMarkdownState,
  info: unknown,
) => string;

interface ToMarkdownExtension {
  extensions?: ToMarkdownExtension[];
  handlers?: Record<string, ToMarkdownHandle | undefined>;
}

function findRootHandler(extensions: ToMarkdownExtension[]): ToMarkdownHandle | undefined {
  return extensions.reduce<ToMarkdownHandle | undefined>(
    (found, ext) => ext.handlers?.root ?? findRootHandler(ext.extensions ?? []) ?? found,
    undefined,
  );
}

interface UnifiedDataBucket {
  micromarkExtensions?: unknown[];
  toMarkdownExtensions?: ToMarkdownExtension[];
}

function remarkTautCjkEmphasis(this: { data: () => UnifiedDataBucket }) {
  const data = this.data();
  const micromarkExtensions = data.micromarkExtensions ?? (data.micromarkExtensions = []);
  const toMarkdownExtensions = data.toMarkdownExtensions ?? (data.toMarkdownExtensions = []);

  micromarkExtensions.push(createCjkStarAttentionExtension());

  const prevRoot = findRootHandler(toMarkdownExtensions);
  const cjkRootHandler: ToMarkdownHandle = (node, parent, state, info) => {
    const origContainerPhrasing = state.containerPhrasing;
    state.containerPhrasing = (phrasingNode, phrasingInfo) => {
      const serialized = origContainerPhrasing.call(state, phrasingNode, phrasingInfo);
      return unescapeCjkEmphasisReferences(serialized);
    };
    try {
      return prevRoot ? prevRoot(node, parent, state, info) : state.containerFlow(node, info);
    } finally {
      state.containerPhrasing = origContainerPhrasing;
    }
  };

  toMarkdownExtensions.push({
    handlers: {
      root: cjkRootHandler,
    },
  });
}

export const cjkEmphasisPlugin = $remark(
  "remarkTautCjkEmphasis",
  () =>
    remarkTautCjkEmphasis as unknown as Parameters<typeof $remark>[1] extends (
      ...args: never[]
    ) => infer R
      ? R
      : never,
);
