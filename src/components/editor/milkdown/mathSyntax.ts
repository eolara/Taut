import { $remark } from "@milkdown/kit/utils";
import remarkMath from "remark-math";

const CJK_CHAR_RE = /[\u3000-\u303F\u4E00-\u9FFF\uFF00-\uFFEF]/;
const LATEX_TEXT_CMD_RE = /\\(?:text|textrm|textbf|textit|mathrm|operatorname|mbox)\s*\{[^{}]*\}/g;

function isMicromarkLineEnding(code: number | null): code is number {
  return code !== null && (code < -2 || code === 10 || code === 13);
}

function isMicromarkWhitespace(code: number | null): boolean {
  return code === 32 || code === 9 || code === -2 || code === -1 || isMicromarkLineEnding(code);
}

function isAsciiDigit(code: number | null): boolean {
  return code !== null && code >= 48 && code <= 57;
}

function endsWithUnescapedBackslash(value: string): boolean {
  let backslashes = 0;
  for (let i = value.length - 1; i >= 0 && value.charCodeAt(i) === 92; i -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

/**
 * Detects currency-like prose mistakenly spanned by two single `$` signs
 * (e.g. `$100到$200`, `$200，公式$`, `$100-$200`) while allowing genuine LaTeX
 * expressions that begin with digits (e.g. `$2 + 2 = 4$`, `$10^{-5}$`, `$1, 2, \dots, n$`).
 */
export function isLikelyCurrencyProse(expr: string): boolean {
  if (!expr) return true;
  if (!/^\d/.test(expr)) return false;

  // Strip explicit LaTeX text wrappers before checking for prose CJK characters.
  const withoutLatexText = expr.replace(LATEX_TEXT_CMD_RE, "");
  if (CJK_CHAR_RE.test(withoutLatexText)) {
    return true;
  }

  // Price range prefix right before a second `$` (e.g. typing `$100-$200` or `$100~$200`).
  if (/^\d+(?:,\d{3})*(?:\.\d+)?\s*[-–—~]$/.test(expr)) {
    return true;
  }

  // Currency number followed by prose words/punctuation with no LaTeX commands or math operators.
  if (
    /^\d+(?:,\d{3})*(?:\.\d+)?(?:\/[A-Za-z]+)?[\s,;)]+[A-Za-z]{2,}/.test(withoutLatexText) &&
    !/[\\^_=<>±×÷]/.test(withoutLatexText)
  ) {
    return true;
  }

  return false;
}

export function isSafeInlineMathExpression(expr: string): boolean {
  if (!expr || expr.includes("\n") || expr.includes("\r")) return false;
  if (/^\s|\s$/.test(expr)) return false;
  if (endsWithUnescapedBackslash(expr)) return false;
  return !isLikelyCurrencyProse(expr);
}

/**
 * Distinguishes genuine LaTeX expressions inside `\(...\)` or standalone `\[...\]`
 * from ordinary CommonMark backslash-escaped prose like `\(optional\)` or `\[not link\]`.
 */
export function isLikelyLatexMathExpression(rawExpr: string): boolean {
  const trimmed = rawExpr.trim();
  if (!trimmed) return false;

  // Multi-line block math (used by `\[ ... \]`) is valid as long as it has non-whitespace content
  // and does not look like a plain single-phrase prose note.
  const isMultiline = trimmed.includes("\n") || trimmed.includes("\r");
  if (!isMultiline && !isSafeInlineMathExpression(trimmed)) {
    return false;
  }

  // Explicit LaTeX command (e.g. `\alpha`, `\frac`, `\ce{H2O}`, `\int`, `\text{...}`)
  if (/\\[A-Za-z]+/.test(trimmed)) return true;
  // LaTeX structural/operator symbols or Greek letters
  if (/[=^_<>±×÷∑∫√∞≠≤≥≈∈∉⊂⊃∪∩→←↔⇒⇔∀∃∂∇{}\u0370-\u03FF]/.test(trimmed)) return true;
  // Arithmetic / binary math expressions (e.g. `a + b`, `x - 1`, `1/2`, `2 * n`, `-x`)
  if (/[A-Za-z0-9)\]}]\s*[+*/-]\s*[A-Za-z0-9([{]/.test(trimmed)) return true;
  if (/^-[A-Za-z0-9([{]/.test(trimmed)) return true;
  // Mathematical function notation (e.g. `f(x)`, `P(A|B)`, `O(n)`)
  if (/^[A-Za-z][A-Za-z0-9']*\([^)]+\)$/.test(trimmed)) return true;
  // Single-letter or digit-indexed math variable (e.g. `x`, `n`, `k`, `x1`)
  if (/^[A-Za-z][0-9]?$/.test(trimmed)) return true;
  // Pure numeric value (e.g. `0`, `42`, `3.14`)
  if (/^-?\d+(?:\.\d+)?%?$/.test(trimmed)) return true;

  return false;
}

function isEscapedAt(text: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && text.charCodeAt(i) === 92; i -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

function normalizeInlineLatexParensInSegment(segment: string): string {
  if (!segment.includes("\\(")) return segment;

  let out = "";
  let i = 0;

  while (i < segment.length) {
    // Skip inline code spans (`...`, ``...``) verbatim so code snippets stay intact.
    if (segment[i] === "`") {
      let tickCount = 1;
      while (i + tickCount < segment.length && segment[i + tickCount] === "`") {
        tickCount += 1;
      }
      const fence = "`".repeat(tickCount);
      const closeIdx = segment.indexOf(fence, i + tickCount);
      if (closeIdx !== -1) {
        out += segment.slice(i, closeIdx + tickCount);
        i = closeIdx + tickCount;
        continue;
      }
      out += fence;
      i += tickCount;
      continue;
    }

    // Match unescaped `\(` ... `\)` on the same line.
    if (segment[i] === "\\" && segment[i + 1] === "(" && !isEscapedAt(segment, i)) {
      let j = i + 2;
      let closeIdx = -1;
      while (j < segment.length) {
        if (segment[j] === "\n" || segment[j] === "\r") {
          break;
        }
        if (segment[j] === "\\" && segment[j + 1] === ")" && !isEscapedAt(segment, j)) {
          closeIdx = j;
          break;
        }
        j += 1;
      }

      if (closeIdx !== -1) {
        const inner = segment.slice(i + 2, closeIdx);
        const trimmed = inner.trim();
        if (isLikelyLatexMathExpression(trimmed)) {
          out += `$${trimmed}$`;
          i = closeIdx + 2;
          continue;
        }
      }
    }

    out += segment[i];
    i += 1;
  }

  return out;
}

/**
 * Converts AI-chat-style LaTeX delimiters (`\(...\)` inline and standalone `\[...\]` display blocks)
 * into portable Markdown `$...$` / `$$...$$` while keeping fenced code blocks, inline code spans,
 * currency values (`$100`), and CommonMark escapes (`\[not link\]`, `\(optional\)`) untouched.
 */
export function normalizeAiLatexDelimiters(markdown: string): string {
  if (!markdown.includes("\\(") && !markdown.includes("\\[")) {
    return markdown;
  }

  const normalizedNewlines = markdown.replace(/\r\n?/g, "\n");
  const lines = normalizedNewlines.split("\n");
  const out: string[] = [];

  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];

    // Track fenced code blocks verbatim.
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      const ch = marker[0] as "`" | "~";
      if (!activeFenceChar) {
        activeFenceChar = ch;
        activeFenceLen = marker.length;
      } else if (
        activeFenceChar === ch &&
        marker.length >= activeFenceLen &&
        /^\s*$/.test(line.slice(fenceMatch[0].length))
      ) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      out.push(line);
      continue;
    }

    if (activeFenceChar) {
      out.push(line);
      continue;
    }

    // Match standalone single-line display math: optional indent/quote + `\[ ... \]`
    const singleBlockMatch = line.match(/^(\s*(?:>\s*)*)\\\[(.+)\\\]\s*$/);
    if (singleBlockMatch) {
      const prefix = singleBlockMatch[1];
      const body = singleBlockMatch[2].trim();
      if (isLikelyLatexMathExpression(body)) {
        out.push(`${prefix}$$`);
        out.push(`${prefix}${body}`);
        out.push(`${prefix}$$`);
        continue;
      }
    }

    // Match multi-line display math starting with `\[` (optionally with first-line math content).
    const openBlockMatch = line.match(/^(\s*(?:>\s*)*)\\\[(.*)$/);
    if (openBlockMatch && !line.includes("\\]")) {
      const prefix = openBlockMatch[1];
      const firstTail = openBlockMatch[2].trim();
      let closeLineIdx = -1;
      const bodyLines: string[] = [];
      if (firstTail) {
        bodyLines.push(firstTail);
      }

      for (let k = idx + 1; k < lines.length; k += 1) {
        const candidate = lines[k];
        // Stop scanning if we hit a fenced code boundary before closing.
        if (/^\s{0,3}(?:`{3,}|~{3,})/.test(candidate)) {
          break;
        }
        const strippedCandidate =
          prefix.length > 0 && candidate.startsWith(prefix)
            ? candidate.slice(prefix.length)
            : candidate;
        const closeMatch = strippedCandidate.match(/^(.*)\\\]\s*$/);
        if (closeMatch) {
          const beforeClose = closeMatch[1].trimEnd();
          if (beforeClose.trim().length > 0) {
            bodyLines.push(beforeClose);
          }
          closeLineIdx = k;
          break;
        }
        bodyLines.push(strippedCandidate);
      }

      if (closeLineIdx !== -1) {
        const joined = bodyLines.join("\n").trim();
        if (joined.length > 0) {
          out.push(`${prefix}$$`);
          for (const bLine of joined.split("\n")) {
            out.push(`${prefix}${bLine}`);
          }
          out.push(`${prefix}$$`);
          idx = closeLineIdx;
          continue;
        }
      }
    }

    out.push(normalizeInlineLatexParensInSegment(line));
  }

  return out.join("\n");
}

interface MicromarkToken {
  type: string;
  end: unknown;
}

type MicromarkEvent = ["enter" | "exit", MicromarkToken, unknown];

interface MicromarkEffects {
  enter: (type: string) => MicromarkToken;
  exit: (type: string) => MicromarkToken;
  consume: (code: number) => void;
}

type MicromarkState = (code: number | null) => MicromarkState | undefined;

interface MicromarkContext {
  events: MicromarkEvent[];
}

function resolveSafeMathText(events: MicromarkEvent[]): MicromarkEvent[] {
  let tailExitIndex = events.length - 4;
  let headEnterIndex = 3;

  // Trim symmetric single space/EOL padding for multi-dollar inline math (`$$ x $$`).
  if (
    (events[headEnterIndex]?.[1].type === "lineEnding" ||
      events[headEnterIndex]?.[1].type === "space") &&
    (events[tailExitIndex]?.[1].type === "lineEnding" ||
      events[tailExitIndex]?.[1].type === "space")
  ) {
    let idx = headEnterIndex;
    while (++idx < tailExitIndex) {
      if (events[idx]?.[1].type === "mathTextData") {
        events[tailExitIndex][1].type = "mathTextPadding";
        events[headEnterIndex][1].type = "mathTextPadding";
        headEnterIndex += 2;
        tailExitIndex -= 2;
        break;
      }
    }
  }

  // Merge adjacent spaces and mathTextData tokens into contiguous mathTextData spans.
  let index = headEnterIndex - 1;
  tailExitIndex += 1;
  let enter: number | undefined;
  while (++index <= tailExitIndex) {
    if (enter === undefined) {
      if (index !== tailExitIndex && events[index]?.[1].type !== "lineEnding") {
        enter = index;
      }
    } else if (index === tailExitIndex || events[index]?.[1].type === "lineEnding") {
      events[enter][1].type = "mathTextData";
      if (index !== enter + 2) {
        events[enter][1].end = events[index - 1][1].end;
        events.splice(enter + 2, index - enter - 2);
        tailExitIndex -= index - enter - 2;
        index = enter + 2;
      }
      enter = undefined;
    }
  }

  return events;
}

/**
 * Pandoc / currency-safe micromark `mathText` construct:
 * - Double-dollar `$$...$$` inline math keeps full micromark-extension-math behavior.
 * - Single-dollar `$...$` enforces strict Pandoc-style boundaries:
 *   - opening `$` cannot be followed by whitespace or newline;
 *   - closing `$` cannot be preceded by whitespace or unescaped `\`, nor followed by a digit;
 *   - cannot span line breaks or unescaped nested `$`;
 *   - rejects currency prose patterns like `$100 and $200` or `$100到$200`.
 */
function createSafeMathTextConstruct() {
  return {
    name: "mathText",
    previous(this: MicromarkContext, code: number | null): boolean {
      return code !== 36 || this.events[this.events.length - 1]?.[1].type === "characterEscape";
    },
    resolve: resolveSafeMathText,
    tokenize(effects: MicromarkEffects, ok: MicromarkState, nok: MicromarkState): MicromarkState {
      let sizeOpen = 0;
      let size = 0;
      let closeToken: MicromarkToken | null = null;
      let lastCode: number | null = null;
      let escaped = false;
      const innerCodes: number[] = [];

      const start: MicromarkState = (code) => {
        effects.enter("mathText");
        effects.enter("mathTextSequence");
        return sequenceOpen(code);
      };

      const sequenceOpen: MicromarkState = (code) => {
        if (code === 36) {
          effects.consume(code);
          sizeOpen += 1;
          return sequenceOpen;
        }
        if (sizeOpen === 1 && (code === null || isMicromarkWhitespace(code))) {
          return nok(code);
        }
        effects.exit("mathTextSequence");
        return between(code);
      };

      const between: MicromarkState = (code) => {
        if (code === null) {
          return nok(code);
        }

        if (sizeOpen === 1 && isMicromarkLineEnding(code)) {
          return nok(code);
        }

        if (code === 36 && !escaped) {
          if (sizeOpen === 1 && (lastCode === null || isMicromarkWhitespace(lastCode))) {
            return nok(code);
          }
          closeToken = effects.enter("mathTextSequence");
          size = 0;
          return sequenceClose(code);
        }

        if (code === 32) {
          escaped = false;
          lastCode = 32;
          if (sizeOpen === 1) innerCodes.push(32);
          effects.enter("space");
          effects.consume(code);
          effects.exit("space");
          return between;
        }

        if (isMicromarkLineEnding(code)) {
          escaped = false;
          lastCode = code;
          effects.enter("lineEnding");
          effects.consume(code);
          effects.exit("lineEnding");
          return between;
        }

        effects.enter("mathTextData");
        return data(code);
      };

      const data: MicromarkState = (code) => {
        if (
          code === null ||
          code === 32 ||
          isMicromarkLineEnding(code) ||
          (code === 36 && !escaped)
        ) {
          effects.exit("mathTextData");
          return between(code);
        }

        if (sizeOpen === 1) {
          if (escaped) {
            escaped = false;
          } else if (code === 92) {
            escaped = true;
          }
          if (code > 0) innerCodes.push(code);
        }

        lastCode = code;
        effects.consume(code);
        return data;
      };

      const sequenceClose: MicromarkState = (code) => {
        if (code === 36) {
          effects.consume(code);
          size += 1;
          return sequenceClose;
        }

        if (size === sizeOpen) {
          if (sizeOpen === 1) {
            if (isAsciiDigit(code)) {
              return nok(code);
            }
            const inner = String.fromCodePoint(...innerCodes);
            if (!isSafeInlineMathExpression(inner)) {
              return nok(code);
            }
          }
          effects.exit("mathTextSequence");
          effects.exit("mathText");
          return ok(code);
        }

        if (sizeOpen === 1) {
          return nok(code);
        }

        if (closeToken) {
          closeToken.type = "mathTextData";
        }
        return data(code);
      };

      return start;
    },
  };
}

function createLatexParenMathTextConstruct() {
  return {
    name: "tautLatexParenMath",
    tokenize(effects: MicromarkEffects, ok: MicromarkState, nok: MicromarkState): MicromarkState {
      let escaped = false;
      const innerCodes: number[] = [];

      const start: MicromarkState = (code) => {
        if (code !== 92) return nok(code); // `\`
        effects.enter("mathText");
        effects.enter("mathTextSequence");
        effects.consume(code);
        return openParen;
      };

      const openParen: MicromarkState = (code) => {
        if (code !== 40) return nok(code); // `(`
        effects.consume(code);
        effects.exit("mathTextSequence");
        return leadingSpace;
      };

      const leadingSpace: MicromarkState = (code) => {
        if (code === 32 || code === 9) {
          effects.enter("mathTextPadding");
          effects.consume(code);
          effects.exit("mathTextPadding");
          return leadingSpace;
        }
        if (code === null || isMicromarkLineEnding(code)) {
          return nok(code);
        }
        return between(code);
      };

      const between: MicromarkState = (code) => {
        if (code === null || isMicromarkLineEnding(code)) {
          return nok(code);
        }
        if (code === 92 && !escaped) {
          return afterBackslash(code);
        }
        if (code === 32 || code === 9) {
          return pendingSpace(code);
        }
        effects.enter("mathTextData");
        return data(code);
      };

      const pendingSpace: MicromarkState = (code) => {
        effects.enter("mathTextPadding");
        return consumePendingSpaces(code);
      };

      const consumePendingSpaces: MicromarkState = (code) => {
        if (code === 32 || code === 9) {
          effects.consume(code);
          innerCodes.push(code);
          return consumePendingSpaces;
        }
        effects.exit("mathTextPadding");
        if (code === 92 && !escaped) {
          return afterBackslash(code);
        }
        if (code === null || isMicromarkLineEnding(code)) {
          return nok(code);
        }
        effects.enter("mathTextData");
        return data(code);
      };

      const data: MicromarkState = (code) => {
        if (code === null || isMicromarkLineEnding(code) || code === 32 || code === 9) {
          effects.exit("mathTextData");
          return between(code);
        }
        if (code === 92 && !escaped) {
          effects.exit("mathTextData");
          return afterBackslash(code);
        }
        if (escaped) {
          escaped = false;
        }
        if (code > 0) innerCodes.push(code);
        effects.consume(code);
        return data;
      };

      // Peek whether `\` is the closing `\)` or an ordinary LaTeX command like `\alpha` / `\\`.
      let backslashToken: MicromarkToken | null = null;
      const afterBackslash: MicromarkState = (code) => {
        if (code !== 92) return nok(code);
        backslashToken = effects.enter("mathTextSequence");
        effects.consume(code);
        return checkCloseParen;
      };

      const checkCloseParen: MicromarkState = (code) => {
        if (code === 41) {
          // Closing `\)`
          const inner = String.fromCodePoint(...innerCodes);
          if (!isLikelyLatexMathExpression(inner)) {
            return nok(code);
          }
          effects.consume(code);
          effects.exit("mathTextSequence");
          effects.exit("mathText");
          return ok;
        }
        if (code === null || isMicromarkLineEnding(code)) {
          return nok(code);
        }
        // Not `\)` -> reclassify `\` as regular `mathTextData` and continue!
        if (backslashToken) {
          backslashToken.type = "mathTextData";
          backslashToken = null;
        }
        innerCodes.push(92);
        escaped = false;
        if (code > 0) innerCodes.push(code);
        effects.consume(code);
        return data;
      };

      return start;
    },
    resolve(events: MicromarkEvent[]): MicromarkEvent[] {
      // Promote any interior `mathTextPadding` spaces between two `mathTextData` tokens
      // back to `mathTextData` while keeping leading/trailing spaces right next to `\(`/`\)` stripped.
      let firstData = -1;
      let lastData = -1;
      for (let i = 0; i < events.length; i += 1) {
        if (events[i][1].type === "mathTextData") {
          if (firstData === -1) firstData = i;
          lastData = i;
        }
      }
      if (firstData !== -1 && lastData !== -1) {
        for (let i = firstData; i <= lastData; i += 1) {
          if (events[i][1].type === "mathTextPadding") {
            events[i][1].type = "mathTextData";
          }
        }
      }
      return events;
    },
  };
}

function createLatexBracketMathFlowConstruct() {
  return {
    name: "tautLatexBracketMathFlow",
    tokenize(effects: MicromarkEffects, ok: MicromarkState, nok: MicromarkState): MicromarkState {
      let openSpaces = 0;
      let isMultiline = false;
      const singleLineCodes: number[] = [];

      const start: MicromarkState = (code) => {
        if (code === 32 && openSpaces < 3) {
          openSpaces += 1;
          effects.enter("space");
          effects.consume(code);
          effects.exit("space");
          return start;
        }
        if (code !== 92) return nok(code); // `\`
        effects.enter("mathFlow");
        effects.enter("mathFlowFence");
        effects.consume(code);
        return openBracket;
      };

      const openBracket: MicromarkState = (code) => {
        if (code !== 91) return nok(code); // `[`
        effects.consume(code);
        effects.exit("mathFlowFence");
        return afterOpen;
      };

      const afterOpen: MicromarkState = (code) => {
        if (code === 32 || code === 9) {
          effects.enter("mathFlowPadding");
          effects.consume(code);
          effects.exit("mathFlowPadding");
          return afterOpen;
        }
        if (isMicromarkLineEnding(code)) {
          isMultiline = true;
          effects.enter("lineEnding");
          effects.consume(code);
          effects.exit("lineEnding");
          return lineStart;
        }
        if (code === null) {
          return nok(code);
        }
        return lineContent(code);
      };

      const lineStart: MicromarkState = (code) => {
        if (code === null) return nok(code);
        if (isMicromarkLineEnding(code)) {
          effects.enter("lineEnding");
          effects.consume(code);
          effects.exit("lineEnding");
          return lineStart;
        }
        if (code === 32 || code === 9) {
          effects.enter("mathFlowPadding");
          return consumeIndentOrSpace(code);
        }
        return lineContent(code);
      };

      const consumeIndentOrSpace: MicromarkState = (code) => {
        if (code === 32 || code === 9) {
          effects.consume(code);
          if (!isMultiline) singleLineCodes.push(code);
          return consumeIndentOrSpace;
        }
        effects.exit("mathFlowPadding");
        if (code === null) return nok(code);
        if (isMicromarkLineEnding(code)) {
          isMultiline = true;
          effects.enter("lineEnding");
          effects.consume(code);
          effects.exit("lineEnding");
          return lineStart;
        }
        return lineContent(code);
      };

      let closeFenceToken: MicromarkToken | null = null;
      const lineContent: MicromarkState = (code) => {
        if (code === null) return nok(code);
        if (isMicromarkLineEnding(code)) {
          isMultiline = true;
          effects.enter("lineEnding");
          effects.consume(code);
          effects.exit("lineEnding");
          return lineStart;
        }
        if (code === 92) {
          closeFenceToken = effects.enter("mathFlowFence");
          effects.consume(code);
          return checkCloseBracket;
        }
        if (code === 32 || code === 9) {
          effects.enter("mathFlowPadding");
          return consumeIndentOrSpace(code);
        }
        effects.enter("mathFlowValue");
        return consumeValue(code);
      };

      const consumeValue: MicromarkState = (code) => {
        if (
          code === null ||
          isMicromarkLineEnding(code) ||
          code === 92 ||
          code === 32 ||
          code === 9
        ) {
          effects.exit("mathFlowValue");
          return lineContent(code);
        }
        if (!isMultiline && code > 0) singleLineCodes.push(code);
        effects.consume(code);
        return consumeValue;
      };

      const checkCloseBracket: MicromarkState = (code) => {
        if (code === 93) {
          // `\]`
          effects.consume(code);
          effects.exit("mathFlowFence");
          closeFenceToken = null;
          return afterClose;
        }
        if (code === null) return nok(code);
        // Not `\]` -> reclassify `\` as regular `mathFlowValue` (e.g., `\frac`, `\\`).
        if (closeFenceToken) {
          closeFenceToken.type = "mathFlowValue";
          closeFenceToken = null;
        }
        if (!isMultiline) singleLineCodes.push(92);
        if (isMicromarkLineEnding(code)) {
          effects.exit("mathFlowValue");
          isMultiline = true;
          effects.enter("lineEnding");
          effects.consume(code);
          effects.exit("lineEnding");
          return lineStart;
        }
        if (!isMultiline && code > 0) singleLineCodes.push(code);
        effects.consume(code);
        return consumeValue;
      };

      const afterClose: MicromarkState = (code) => {
        if (code === 32 || code === 9) {
          effects.enter("space");
          effects.consume(code);
          effects.exit("space");
          return afterClose;
        }
        if (code === null || isMicromarkLineEnding(code)) {
          if (!isMultiline) {
            const inner = String.fromCodePoint(...singleLineCodes);
            if (!isLikelyLatexMathExpression(inner)) {
              return nok(code);
            }
          }
          effects.exit("mathFlow");
          return ok(code);
        }
        // Trailing non-whitespace prose on the same line -> not a standalone display block.
        return nok(code);
      };

      return start;
    },
    resolve(events: MicromarkEvent[]): MicromarkEvent[] {
      // Promote interior `mathFlowPadding` spaces between value/lineEnding tokens back to `mathFlowValue`
      // while keeping outer leading/trailing spaces stripped cleanly.
      let firstVal = -1;
      let lastVal = -1;
      for (let i = 0; i < events.length; i += 1) {
        if (events[i][1].type === "mathFlowValue") {
          if (firstVal === -1) firstVal = i;
          lastVal = i;
        }
      }
      if (firstVal !== -1 && lastVal !== -1) {
        for (let i = firstVal; i <= lastVal; i += 1) {
          if (events[i][1].type === "mathFlowPadding") {
            events[i][1].type = "mathFlowValue";
          }
        }
      }
      return events;
    },
  };
}

interface UnifiedDataBucket {
  micromarkExtensions?: Array<{
    flow?: Record<number, unknown>;
    text?: Record<number, unknown>;
  }>;
  toMarkdownExtensions?: Array<{
    unsafe?: Array<{
      character?: string;
      after?: string;
      inConstruct?: string | string[];
    }>;
  }>;
}

function remarkTautMath(this: { data: () => UnifiedDataBucket }) {
  remarkMath.call(this as never, { singleDollarTextMath: true });
  const data = this.data();

  const lastMicromark = data.micromarkExtensions?.[data.micromarkExtensions.length - 1];
  if (lastMicromark?.text && 36 in lastMicromark.text) {
    lastMicromark.text[36] = createSafeMathTextConstruct();
  }
  if (lastMicromark) {
    lastMicromark.flow = {
      ...lastMicromark.flow,
      92: createLatexBracketMathFlowConstruct(),
    };
    lastMicromark.text = {
      ...lastMicromark.text,
      92: createLatexParenMathTextConstruct(),
    };
  }

  // Refine phrasing `$` escaping so currency like `$100` or `$ 50` in edited prose
  // stays clean instead of being noisily rewritten into `\$100`.
  const lastToMarkdown = data.toMarkdownExtensions?.[data.toMarkdownExtensions.length - 1];
  if (lastToMarkdown?.unsafe) {
    for (const rule of lastToMarkdown.unsafe) {
      if (rule.character === "$" && rule.inConstruct === "phrasing" && !rule.after) {
        rule.after = "[^\\s0-9]";
      }
    }
  }
}

export const remarkMathPlugin = $remark(
  "remarkMath",
  () =>
    remarkTautMath as unknown as Parameters<typeof $remark>[1] extends (...args: never[]) => infer R
      ? R
      : never,
);
