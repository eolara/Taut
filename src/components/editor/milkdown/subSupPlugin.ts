import { inputRulesCtx, SchemaReady } from "@milkdown/kit/core";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import { strikethroughInputRule, strikethroughSchema } from "@milkdown/kit/preset/gfm";
import { markRule } from "@milkdown/kit/prose";
import { toggleMark } from "@milkdown/kit/prose/commands";
import { $command, $inputRule, $markSchema, $remark } from "@milkdown/kit/utils";

const TILDE_CODE = 126; // '~'
const CARET_CODE = 94; // '^'
const LEFT_BRACKET_CODE = 91; // '['

const CONSTRUCTS_WITHOUT_SUBSUP = [
  "autolink",
  "destinationLiteral",
  "destinationRaw",
  "reference",
  "titleQuote",
  "titleApostrophe",
];

interface MicromarkPoint {
  line: number;
  column: number;
  offset: number;
}

interface MicromarkToken {
  type: string;
  start: MicromarkPoint;
  end: MicromarkPoint;
  _open?: boolean;
  _close?: boolean;
}

interface MicromarkContext {
  previous: number | null;
  events: MicromarkEvent[];
  sliceSerialize: (token: MicromarkToken) => string;
  parser: {
    constructs: {
      insideSpan: {
        null?: Array<{
          resolveAll?: (events: MicromarkEvent[], ctx: MicromarkContext) => MicromarkEvent[];
        }>;
      };
    };
  };
}

type MicromarkEvent = ["enter" | "exit", MicromarkToken, MicromarkContext];

interface MicromarkEffects {
  enter: (type: string) => MicromarkToken;
  exit: (type: string) => MicromarkToken;
  consume: (code: number) => void;
}

type MicromarkState = (code: number | null) => MicromarkState | undefined;

function isWhitespaceOrEof(code: number | null): boolean {
  if (code === null || code < 0) return true;
  if (code === 32 || code === 9 || code === 10 || code === 13 || code === 160) return true;
  return code > 127 && /\s/.test(String.fromCodePoint(code));
}

function spliceEvents(
  target: MicromarkEvent[],
  start: number,
  remove: number,
  items: MicromarkEvent[],
): void {
  target.splice(start, remove);
  const chunkSize = 10_000;
  for (let offset = 0; offset < items.length; offset += chunkSize) {
    const chunk = items.slice(offset, offset + chunkSize);
    target.splice(start + offset, 0, ...chunk);
  }
}

function runResolveAll(
  constructs: Array<{
    resolveAll?: (events: MicromarkEvent[], ctx: MicromarkContext) => MicromarkEvent[];
  }>,
  events: MicromarkEvent[],
  context: MicromarkContext,
): MicromarkEvent[] {
  let result = events;
  const called = new Set<unknown>();
  for (const construct of constructs) {
    if (construct.resolveAll && !called.has(construct.resolveAll)) {
      called.add(construct.resolveAll);
      result = construct.resolveAll(result, context);
    }
  }
  return result;
}

function createSingleCharInlineExtension(options: {
  name: "subscript" | "superscript";
  code: number;
  rejectAfterCode?: number;
}) {
  const { name, code: markerCode, rejectAfterCode } = options;
  const tempType = `${name}SequenceTemporary`;
  const seqType = `${name}Sequence`;
  const textType = `${name}Text`;

  const resolveAll = (events: MicromarkEvent[], context: MicromarkContext): MicromarkEvent[] => {
    let index = -1;
    while (++index < events.length) {
      if (
        events[index]?.[0] === "enter" &&
        events[index][1].type === tempType &&
        events[index][1]._close
      ) {
        let open = index;
        while (open--) {
          if (
            events[open]?.[0] === "exit" &&
            events[open][1].type === tempType &&
            events[open][1]._open
          ) {
            const innerEvents = events.slice(open + 1, index);
            // Enforce compact, single-line, whitespace-free sub/sup content (e.g. `H~2~O`, `x^2^`)
            // so prose ranges like `10 ~ 20 ~ 30` are never hijacked.
            let invalidInner = innerEvents.length === 0;
            if (!invalidInner) {
              for (const ev of innerEvents) {
                if (ev[0] !== "enter") continue;
                if (ev[1].type === "lineEnding" || ev[1].type === "lineEndingBlank") {
                  invalidInner = true;
                  break;
                }
                const slice = context.sliceSerialize(ev[1]);
                if (/\s/.test(slice)) {
                  invalidInner = true;
                  break;
                }
              }
            }
            if (invalidInner) {
              continue;
            }

            events[index][1].type = seqType;
            events[open][1].type = seqType;

            const outerToken: MicromarkToken = {
              type: name,
              start: { ...events[open][1].start },
              end: { ...events[index][1].end },
            };
            const textToken: MicromarkToken = {
              type: textType,
              start: { ...events[open][1].end },
              end: { ...events[index][1].start },
            };

            const nextEvents: MicromarkEvent[] = [
              ["enter", outerToken, context],
              ["enter", events[open][1], context],
              ["exit", events[open][1], context],
              ["enter", textToken, context],
            ];

            const insideSpan = context.parser.constructs.insideSpan.null;
            if (insideSpan) {
              const inner = runResolveAll(insideSpan, innerEvents, context);
              nextEvents.push(...inner);
            }

            nextEvents.push(
              ["exit", textToken, context],
              ["enter", events[index][1], context],
              ["exit", events[index][1], context],
              ["exit", outerToken, context],
            );

            spliceEvents(events, open - 1, index - open + 3, nextEvents);
            index = open + nextEvents.length - 2;
            break;
          }
        }
      }
    }

    for (const event of events) {
      if (event[1].type === tempType) {
        event[1].type = "data";
      }
    }
    return events;
  };

  const tokenize = function (
    this: MicromarkContext,
    effects: MicromarkEffects,
    ok: MicromarkState,
    nok: MicromarkState,
  ): MicromarkState {
    const previous = this.previous;
    const events = this.events;
    let size = 0;

    const start: MicromarkState = (code) => {
      if (previous === markerCode && events[events.length - 1]?.[1].type !== "characterEscape") {
        return nok(code);
      }
      // Never intercept footnote syntax `[^1]` when parsing `^`.
      if (rejectAfterCode !== undefined && previous === rejectAfterCode) {
        return nok(code);
      }
      effects.enter(tempType);
      return more(code);
    };

    const more: MicromarkState = (code) => {
      if (code === markerCode) {
        // Strictly single `~` or `^`: `~~` must fall through to GFM strikethrough!
        if (size >= 1) return nok(code);
        effects.consume(code);
        size += 1;
        return more;
      }
      if (size !== 1) return nok(code);

      const token = effects.exit(tempType);
      token._open = !isWhitespaceOrEof(code);
      token._close = !isWhitespaceOrEof(previous);
      return ok(code);
    };

    return start;
  };

  const tokenizer = {
    name,
    tokenize,
    resolveAll,
  };

  return {
    text: {
      [markerCode]: tokenizer,
    },
    insideSpan: {
      null: [tokenizer],
    },
    attentionMarkers: {
      null: [markerCode],
    },
  };
}

interface FromMarkdownCompileContext {
  enter: (node: Record<string, unknown>, token: unknown) => void;
  exit: (token: unknown) => void;
}

interface ToMarkdownState {
  enter: (construct: string) => () => void;
  createTracker: (info: Record<string, unknown>) => {
    move: (value: string) => string;
    current: () => Record<string, unknown>;
  };
  containerPhrasing: (node: unknown, info: Record<string, unknown>) => string;
}

function createDelimiterToMarkdownHandler(name: "subscript" | "superscript", marker: "~" | "^") {
  return (
    node: unknown,
    _parent: unknown,
    state: ToMarkdownState,
    info: Record<string, unknown>,
  ): string => {
    const tracker = state.createTracker(info);
    const exit = state.enter(name);
    let value = tracker.move(marker);
    value += state.containerPhrasing(node, {
      ...tracker.current(),
      before: value,
      after: marker,
    });
    value += tracker.move(marker);
    exit();
    return value;
  };
}

interface UnifiedDataBucket {
  micromarkExtensions?: unknown[];
  fromMarkdownExtensions?: unknown[];
  toMarkdownExtensions?: unknown[];
}

interface UnsafeRuleLike {
  character?: string;
  after?: string;
  before?: string;
  inConstruct?: string | string[];
}

interface ToMarkdownExtensionLike {
  unsafe?: UnsafeRuleLike[];
  extensions?: ToMarkdownExtensionLike[];
}

function tightenSingleTildeUnsafeRules(extensions: unknown[]): void {
  for (const ext of extensions) {
    if (!ext || typeof ext !== "object") continue;
    const typed = ext as ToMarkdownExtensionLike;
    if (Array.isArray(typed.unsafe)) {
      for (const rule of typed.unsafe) {
        // `mdast-util-gfm-strikethrough` escapes every single `~` unconditionally even when
        // `singleTilde: false`; tighten it to `~~` so prose like `10 ~ 20 ~ 30` stays clean.
        if (rule.character === "~" && !rule.after && !rule.before) {
          rule.after = "~";
        }
      }
    }
    if (Array.isArray(typed.extensions)) {
      tightenSingleTildeUnsafeRules(typed.extensions);
    }
  }
}

function remarkTautSubSup(this: { data: () => UnifiedDataBucket }) {
  const data = this.data();
  const micromarkExtensions = data.micromarkExtensions ?? (data.micromarkExtensions = []);
  const fromMarkdownExtensions = data.fromMarkdownExtensions ?? (data.fromMarkdownExtensions = []);
  const toMarkdownExtensions = data.toMarkdownExtensions ?? (data.toMarkdownExtensions = []);

  tightenSingleTildeUnsafeRules(toMarkdownExtensions);

  micromarkExtensions.push(
    createSingleCharInlineExtension({ name: "subscript", code: TILDE_CODE }),
    createSingleCharInlineExtension({
      name: "superscript",
      code: CARET_CODE,
      rejectAfterCode: LEFT_BRACKET_CODE,
    }),
  );

  fromMarkdownExtensions.push({
    enter: {
      subscript(this: FromMarkdownCompileContext, token: unknown) {
        this.enter({ type: "subscript", children: [], position: undefined }, token);
      },
      superscript(this: FromMarkdownCompileContext, token: unknown) {
        this.enter({ type: "superscript", children: [], position: undefined }, token);
      },
    },
    exit: {
      subscript(this: FromMarkdownCompileContext, token: unknown) {
        this.exit(token);
      },
      superscript(this: FromMarkdownCompileContext, token: unknown) {
        this.exit(token);
      },
    },
  });

  toMarkdownExtensions.push({
    handlers: {
      subscript: createDelimiterToMarkdownHandler("subscript", "~"),
      superscript: createDelimiterToMarkdownHandler("superscript", "^"),
    },
    unsafe: [
      {
        character: "~",
        after: "[^\\s~]+~",
        inConstruct: "phrasing",
        notInConstruct: CONSTRUCTS_WITHOUT_SUBSUP,
      },
      {
        character: "^",
        after: "[^\\s^]+\\^",
        inConstruct: "phrasing",
        notInConstruct: CONSTRUCTS_WITHOUT_SUBSUP,
      },
    ],
  });
}

export const remarkSubSupPlugin = $remark(
  "remarkSubSup",
  () =>
    remarkTautSubSup as unknown as Parameters<typeof $remark>[1] extends (
      ...args: never[]
    ) => infer R
      ? R
      : never,
);

export const subscriptSchema = $markSchema("subscript", () => ({
  parseDOM: [{ tag: "sub" }],
  toDOM: () => ["sub", { class: "taut-sub" }, 0],
  parseMarkdown: {
    match: (node) => node.type === "subscript",
    runner: (state, node, markType) => {
      if (state.hasMark(markType)) {
        state.next(node.children);
        return;
      }
      state.openMark(markType);
      state.next(node.children);
      state.closeMark(markType);
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === "subscript",
    runner: (state, mark) => {
      state.withMark(mark, "subscript");
    },
  },
}));

export const superscriptSchema = $markSchema("superscript", () => ({
  parseDOM: [{ tag: "sup:not([data-type='footnote_reference'])" }],
  toDOM: () => ["sup", { class: "taut-sup" }, 0],
  parseMarkdown: {
    match: (node) => node.type === "superscript",
    runner: (state, node, markType) => {
      if (state.hasMark(markType)) {
        state.next(node.children);
        return;
      }
      state.openMark(markType);
      state.next(node.children);
      state.closeMark(markType);
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === "superscript",
    runner: (state, mark) => {
      state.withMark(mark, "superscript");
    },
  },
}));

export const toggleSubscriptCommand = $command("ToggleSubscript", (ctx) => () => {
  return toggleMark(subscriptSchema.type(ctx));
});

export const toggleSuperscriptCommand = $command("ToggleSuperscript", (ctx) => () => {
  return toggleMark(superscriptSchema.type(ctx));
});

/**
 * Replaces GFM's default `~{1,2}` strikethrough InputRule with a strict double-tilde
 * `~~...~~` rule so live typing `~sub~` / `H~2~O` is never hijacked into `<del>`.
 */
export const strictDoubleTildeStrikethroughPlugin: MilkdownPlugin = (ctx) => async () => {
  await ctx.wait(SchemaReady);
  if (!ctx.isInjected(strikethroughSchema.ctx.key)) {
    return;
  }

  const strictStrikeRule = markRule(
    /(?<![~\\])~~([^~\s](?:[^~]*[^~\s])?)~~$/,
    strikethroughSchema.type(ctx),
  );

  ctx.update(inputRulesCtx, (rules) => {
    const gfmRule = strikethroughInputRule.inputRule;
    const filtered = gfmRule ? rules.filter((r) => r !== gfmRule) : rules;
    return [...filtered, strictStrikeRule];
  });
};

export const subscriptInputRule = $inputRule((ctx) => {
  return markRule(/(?<![~\\])~([^\s~]+)~$/, subscriptSchema.type(ctx));
});

export const superscriptInputRule = $inputRule((ctx) => {
  return markRule(/(?<![\\[^])\^([^\s^]+)\^$/, superscriptSchema.type(ctx));
});

export const subSupPlugins: MilkdownPlugin[] = [
  remarkSubSupPlugin.options,
  remarkSubSupPlugin.plugin,
  subscriptSchema.ctx,
  subscriptSchema.mark,
  superscriptSchema.ctx,
  superscriptSchema.mark,
  toggleSubscriptCommand,
  toggleSuperscriptCommand,
  strictDoubleTildeStrikethroughPlugin,
  subscriptInputRule,
  superscriptInputRule,
];
