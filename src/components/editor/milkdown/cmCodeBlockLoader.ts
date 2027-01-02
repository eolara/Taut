import type { Extension } from "@codemirror/state";
import type { Decoration as CmDecoration } from "@codemirror/view";

export interface EmbeddedSearchHighlightRange {
  from: number;
  to: number;
  active: boolean;
}

export interface LanguageOption {
  value: string;
  label: string;
  aliases?: readonly string[];
}

export const CODE_BLOCK_LANGUAGES: readonly LanguageOption[] = [
  { value: "typescript", label: "TypeScript", aliases: ["ts", "tsx"] },
  { value: "javascript", label: "JavaScript", aliases: ["js", "jsx"] },
  { value: "rust", label: "Rust", aliases: ["rs"] },
  { value: "python", label: "Python", aliases: ["py"] },
  { value: "go", label: "Go", aliases: ["golang"] },
  { value: "java", label: "Java" },
  { value: "c", label: "C", aliases: ["h"] },
  { value: "cpp", label: "C++", aliases: ["c++", "cc", "cxx", "hpp"] },
  { value: "csharp", label: "C#", aliases: ["cs", "c#"] },
  { value: "kotlin", label: "Kotlin", aliases: ["kt", "kts"] },
  { value: "swift", label: "Swift" },
  { value: "dart", label: "Dart" },
  { value: "bash", label: "Bash", aliases: ["sh", "shell", "zsh"] },
  { value: "powershell", label: "PowerShell", aliases: ["ps", "ps1", "pwsh"] },
  { value: "json", label: "JSON" },
  { value: "yaml", label: "YAML", aliases: ["yml"] },
  { value: "toml", label: "TOML" },
  { value: "sql", label: "SQL" },
  { value: "html", label: "HTML" },
  { value: "xml", label: "XML", aliases: ["svg"] },
  { value: "css", label: "CSS" },
  { value: "markdown", label: "Markdown", aliases: ["md"] },
  { value: "mermaid", label: "Mermaid" },
  { value: "dockerfile", label: "Dockerfile", aliases: ["docker"] },
  { value: "nginx", label: "Nginx" },
  { value: "diff", label: "Diff", aliases: ["patch"] },
  { value: "ruby", label: "Ruby", aliases: ["rb"] },
  { value: "lua", label: "Lua" },
  { value: "ini", label: "INI", aliases: ["properties", "conf"] },
] as const;

const LANGUAGE_ALIASES: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  js: "javascript",
  jsx: "javascript",
  rs: "rust",
  py: "python",
  golang: "go",
  h: "c",
  "c++": "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  cs: "csharp",
  "c#": "csharp",
  kt: "kotlin",
  kts: "kotlin",
  yml: "yaml",
  md: "markdown",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  ps: "powershell",
  ps1: "powershell",
  pwsh: "powershell",
  docker: "dockerfile",
  patch: "diff",
  rb: "ruby",
  svg: "xml",
  properties: "ini",
  conf: "ini",
};

/**
 * Sanitizes user-typed fenced code block language identifiers so arbitrary languages
 * (e.g. `go`, `dockerfile`, `zig`) are preserved verbatim without breaking Markdown fences.
 */
export function sanitizeCodeLanguageInput(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[`~\r\n]+/g, "")
    .split(/\s+/)[0];
  return cleaned ?? "";
}

export function normalizeLanguageAlias(lang: string): string {
  const lower = sanitizeCodeLanguageInput(lang).toLowerCase();
  return LANGUAGE_ALIASES[lower] ?? lower;
}

/**
 * Filters built-in language suggestions for the editable code-block language combobox,
 * ranking exact/prefix matches ahead of substring matches.
 */
export function filterCodeBlockLanguages(rawQuery: string): LanguageOption[] {
  const query = rawQuery.trim().toLowerCase();
  if (!query) {
    return [...CODE_BLOCK_LANGUAGES];
  }

  const prefixMatches: LanguageOption[] = [];
  const substringMatches: LanguageOption[] = [];

  for (const opt of CODE_BLOCK_LANGUAGES) {
    const terms = [opt.value, opt.label.toLowerCase(), ...(opt.aliases ?? [])];
    if (terms.some((term) => term.startsWith(query))) {
      prefixMatches.push(opt);
    } else if (terms.some((term) => term.includes(query))) {
      substringMatches.push(opt);
    }
  }

  return [...prefixMatches, ...substringMatches];
}

/**
 * Dynamically imports only the requested CodeMirror 6 language grammar (or legacy stream mode)
 * so unused parsers never impact cold-start bundle size, while unknown languages degrade cleanly.
 */
export async function loadCodeMirrorLanguage(language: string): Promise<Extension[]> {
  const normalized = normalizeLanguageAlias(language);
  switch (normalized) {
    case "typescript": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return [javascript({ typescript: true, jsx: true })];
    }
    case "javascript": {
      const { javascript } = await import("@codemirror/lang-javascript");
      return [javascript({ jsx: true })];
    }
    case "rust": {
      const { rust } = await import("@codemirror/lang-rust");
      return [rust()];
    }
    case "python": {
      const { python } = await import("@codemirror/lang-python");
      return [python()];
    }
    case "json": {
      const { json } = await import("@codemirror/lang-json");
      return [json()];
    }
    case "html": {
      const { html } = await import("@codemirror/lang-html");
      return [html()];
    }
    case "css": {
      const { css } = await import("@codemirror/lang-css");
      return [css()];
    }
    case "sql": {
      const { sql } = await import("@codemirror/lang-sql");
      return [sql()];
    }
    case "yaml": {
      const { yaml } = await import("@codemirror/lang-yaml");
      return [yaml()];
    }
    case "markdown": {
      const { markdown } = await import("@codemirror/lang-markdown");
      return [markdown()];
    }
    case "bash": {
      const [{ StreamLanguage }, { shell }] = await Promise.all([
        import("@codemirror/language"),
        import("@codemirror/legacy-modes/mode/shell"),
      ]);
      return [StreamLanguage.define(shell)];
    }
    case "go": {
      const [{ StreamLanguage }, { go }] = await Promise.all([
        import("@codemirror/language"),
        import("@codemirror/legacy-modes/mode/go"),
      ]);
      return [StreamLanguage.define(go)];
    }
    case "c":
    case "cpp":
    case "csharp":
    case "java":
    case "kotlin":
    case "dart": {
      const [{ StreamLanguage }, clike] = await Promise.all([
        import("@codemirror/language"),
        import("@codemirror/legacy-modes/mode/clike"),
      ]);
      const modeMap = {
        c: clike.c,
        cpp: clike.cpp,
        csharp: clike.csharp,
        java: clike.java,
        kotlin: clike.kotlin,
        dart: clike.dart,
      } as const;
      return [StreamLanguage.define(modeMap[normalized])];
    }
    case "dockerfile": {
      const [{ StreamLanguage }, { dockerFile }] = await Promise.all([
        import("@codemirror/language"),
        import("@codemirror/legacy-modes/mode/dockerfile"),
      ]);
      return [StreamLanguage.define(dockerFile)];
    }
    case "toml": {
      const [{ StreamLanguage }, { toml }] = await Promise.all([
        import("@codemirror/language"),
        import("@codemirror/legacy-modes/mode/toml"),
      ]);
      return [StreamLanguage.define(toml)];
    }
    case "powershell": {
      const [{ StreamLanguage }, { powerShell }] = await Promise.all([
        import("@codemirror/language"),
        import("@codemirror/legacy-modes/mode/powershell"),
      ]);
      return [StreamLanguage.define(powerShell)];
    }
    case "diff": {
      const [{ StreamLanguage }, { diff }] = await Promise.all([
        import("@codemirror/language"),
        import("@codemirror/legacy-modes/mode/diff"),
      ]);
      return [StreamLanguage.define(diff)];
    }
    case "nginx": {
      const [{ StreamLanguage }, { nginx }] = await Promise.all([
        import("@codemirror/language"),
        import("@codemirror/legacy-modes/mode/nginx"),
      ]);
      return [StreamLanguage.define(nginx)];
    }
    case "ruby": {
      const [{ StreamLanguage }, { ruby }] = await Promise.all([
        import("@codemirror/language"),
        import("@codemirror/legacy-modes/mode/ruby"),
      ]);
      return [StreamLanguage.define(ruby)];
    }
    case "lua": {
      const [{ StreamLanguage }, { lua }] = await Promise.all([
        import("@codemirror/language"),
        import("@codemirror/legacy-modes/mode/lua"),
      ]);
      return [StreamLanguage.define(lua)];
    }
    case "swift": {
      const [{ StreamLanguage }, { swift }] = await Promise.all([
        import("@codemirror/language"),
        import("@codemirror/legacy-modes/mode/swift"),
      ]);
      return [StreamLanguage.define(swift)];
    }
    case "xml": {
      const [{ StreamLanguage }, { xml }] = await Promise.all([
        import("@codemirror/language"),
        import("@codemirror/legacy-modes/mode/xml"),
      ]);
      return [StreamLanguage.define(xml)];
    }
    case "ini": {
      const [{ StreamLanguage }, { properties }] = await Promise.all([
        import("@codemirror/language"),
        import("@codemirror/legacy-modes/mode/properties"),
      ]);
      return [StreamLanguage.define(properties)];
    }
    default:
      return [];
  }
}

/**
 * Builds the theme-aware CodeMirror 6 HighlightStyle covering keys/properties,
 * booleans/nulls/atoms, HTML/XML tags & attributes, functions/macros/decorators,
 * diff hunks, and punctuation across all 28+ supported languages.
 */
export function createCodeBlockHighlightStyle(
  HighlightStyle: typeof import("@codemirror/language").HighlightStyle,
  tags: typeof import("@lezer/highlight").tags,
) {
  return HighlightStyle.define([
    {
      tag: [
        tags.keyword,
        tags.operator,
        tags.operatorKeyword,
        tags.controlKeyword,
        tags.definitionKeyword,
        tags.moduleKeyword,
        tags.modifier,
        tags.self,
        tags.deleted,
        tags.special(tags.string),
      ],
      color: "var(--taut-syn-keyword, #cf222e)",
    },
    {
      tag: [tags.propertyName, tags.definition(tags.propertyName), tags.tagName, tags.inserted],
      color: "var(--taut-syn-prop, var(--taut-syn-type, #116329))",
    },
    {
      tag: [
        tags.function(tags.variableName),
        tags.function(tags.propertyName),
        tags.function(tags.definition(tags.variableName)),
        tags.macroName,
        tags.labelName,
        tags.meta,
        tags.annotation,
      ],
      color: "var(--taut-syn-fn, #8250df)",
    },
    {
      tag: [
        tags.bool,
        tags.null,
        tags.atom,
        tags.number,
        tags.integer,
        tags.float,
        tags.unit,
        tags.color,
        tags.attributeName,
        tags.constant(tags.name),
        tags.standard(tags.name),
        tags.escape,
      ],
      color: "var(--taut-syn-const, #0550ae)",
    },
    {
      tag: [tags.typeName, tags.className, tags.namespace],
      color: "var(--taut-syn-type, #0550ae)",
    },
    {
      tag: [
        tags.string,
        tags.docString,
        tags.attributeValue,
        tags.character,
        tags.regexp,
        tags.url,
      ],
      color: "var(--taut-syn-string, #0a3069)",
    },
    {
      tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
      color: "var(--taut-syn-comment, #6e7781)",
      fontStyle: "italic",
    },
    {
      tag: [tags.punctuation, tags.separator, tags.bracket, tags.angleBracket],
      color: "var(--taut-text-muted, #656d76)",
    },
    {
      tag: tags.heading,
      color: "var(--taut-syn-const, #0550ae)",
      fontWeight: "600",
    },
    { tag: tags.strong, fontWeight: "700" },
    { tag: tags.emphasis, fontStyle: "italic" },
    { tag: tags.strikethrough, textDecoration: "line-through" },
    { tag: tags.link, color: "var(--taut-accent)", textDecoration: "underline" },
    { tag: tags.variableName, color: "var(--taut-text)" },
  ]);
}

export async function createEmbeddedCodeMirror(options: {
  parent: HTMLElement;
  initialCode: string;
  language: string;
  onChange: (nextCode: string) => void;
  onExitBefore?: () => boolean;
  onExitAfter?: () => boolean;
  onUndo?: () => boolean;
  onRedo?: () => boolean;
}) {
  const [
    { Compartment, EditorState, Prec, RangeSetBuilder, StateEffect, StateField, Transaction },
    { Decoration, EditorView, drawSelection, keymap },
    {
      defaultKeymap,
      history,
      historyKeymap,
      indentWithTab,
      redo: cmRedo,
      redoDepth,
      undo: cmUndo,
      undoDepth,
    },
    { HighlightStyle, syntaxHighlighting },
    { tags },
    langExt,
  ] = await Promise.all([
    import("@codemirror/state"),
    import("@codemirror/view"),
    import("@codemirror/commands"),
    import("@codemirror/language"),
    import("@lezer/highlight"),
    loadCodeMirrorLanguage(options.language),
  ]);

  const languageCompartment = new Compartment();
  const setSearchHighlightsEffect = StateEffect.define<EmbeddedSearchHighlightRange[]>();
  const searchMatchMark = Decoration.mark({ class: "cm-taut-search-match" });
  const searchActiveMatchMark = Decoration.mark({
    class: "cm-taut-search-match cm-taut-search-match-active",
  });

  const searchHighlightField = StateField.define({
    create() {
      return Decoration.none;
    },
    update(decorations, tr) {
      let next = tr.docChanged ? decorations.map(tr.changes) : decorations;
      for (const effect of tr.effects) {
        if (effect.is(setSearchHighlightsEffect)) {
          const ranges = effect.value;
          if (ranges.length === 0) {
            next = Decoration.none;
            continue;
          }
          const docLen = tr.state.doc.length;
          const sorted = [...ranges].sort((a, b) => a.from - b.from || a.to - b.to);
          const builder = new RangeSetBuilder<CmDecoration>();
          for (const range of sorted) {
            const from = Math.max(0, Math.min(range.from, docLen));
            const to = Math.max(from, Math.min(range.to, docLen));
            if (to > from) {
              builder.add(from, to, range.active ? searchActiveMatchMark : searchMatchMark);
            }
          }
          next = builder.finish();
        }
      }
      return next;
    },
    provide: (field) => EditorView.decorations.from(field),
  });

  const highlight = createCodeBlockHighlightStyle(HighlightStyle, tags);

  const theme = EditorView.theme({
    "&": {
      backgroundColor: "transparent",
      color: "var(--taut-text)",
      fontFamily: "var(--taut-user-font-mono, var(--taut-font-mono))",
      fontSize: "0.88rem",
    },
    ".cm-scroller": {
      fontFamily: "var(--taut-user-font-mono, var(--taut-font-mono))",
      lineHeight: "1.6",
      overflowX: "auto",
    },
    ".cm-content": {
      fontFamily: "var(--taut-user-font-mono, var(--taut-font-mono))",
      padding: "10px 14px",
      caretColor: "var(--taut-accent)",
    },
    "&.cm-focused": {
      outline: "none",
    },
  });

  const boundaryExitKeymap = Prec.high(
    keymap.of([
      {
        key: "Mod-z",
        run: (cmView) => {
          if (undoDepth(cmView.state) > 0) {
            return cmUndo(cmView);
          }
          return options.onUndo?.() ?? false;
        },
      },
      {
        key: "Mod-y",
        run: (cmView) => {
          if (redoDepth(cmView.state) > 0) {
            return cmRedo(cmView);
          }
          return options.onRedo?.() ?? false;
        },
      },
      {
        key: "Shift-Mod-z",
        run: (cmView) => {
          if (redoDepth(cmView.state) > 0) {
            return cmRedo(cmView);
          }
          return options.onRedo?.() ?? false;
        },
      },
      {
        key: "Mod-Enter",
        run: () => options.onExitAfter?.() ?? false,
      },
      {
        key: "ArrowUp",
        run: (cmView) => {
          const sel = cmView.state.selection.main;
          if (!sel.empty) return false;
          if (cmView.state.doc.lineAt(sel.head).number !== 1) return false;
          return options.onExitBefore?.() ?? false;
        },
      },
      {
        key: "ArrowLeft",
        run: (cmView) => {
          const sel = cmView.state.selection.main;
          if (!sel.empty || sel.head !== 0) return false;
          return options.onExitBefore?.() ?? false;
        },
      },
      {
        key: "ArrowDown",
        run: (cmView) => {
          const sel = cmView.state.selection.main;
          if (!sel.empty) return false;
          if (cmView.state.doc.lineAt(sel.head).number !== cmView.state.doc.lines) return false;
          return options.onExitAfter?.() ?? false;
        },
      },
      {
        key: "ArrowRight",
        run: (cmView) => {
          const sel = cmView.state.selection.main;
          if (!sel.empty || sel.head !== cmView.state.doc.length) return false;
          return options.onExitAfter?.() ?? false;
        },
      },
    ]),
  );

  const view = new EditorView({
    state: EditorState.create({
      doc: options.initialCode,
      extensions: [
        EditorView.contentAttributes.of({ spellcheck: "false" }),
        history(),
        drawSelection(),
        searchHighlightField,
        syntaxHighlighting(highlight),
        theme,
        languageCompartment.of(langExt),
        boundaryExitKeymap,
        keymap.of([
          indentWithTab,
          ...defaultKeymap.filter(
            (binding) =>
              binding.key !== "Mod-/" && binding.key !== "Shift-Mod-k" && binding.key !== "Mod-i",
          ),
          ...historyKeymap,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            options.onChange(update.state.doc.toString());
          }
        }),
      ],
    }),
    parent: options.parent,
  });

  return {
    view,
    focusAt(target: "start" | "end" | number) {
      const docLen = view.state.doc.length;
      const anchor =
        target === "start" ? 0 : target === "end" ? docLen : Math.max(0, Math.min(target, docLen));
      view.dispatch({ selection: { anchor } });
      view.focus();
    },
    setCode(nextCode: string, setOptions?: { addToHistory?: boolean }) {
      const current = view.state.doc.toString();
      if (nextCode !== current) {
        view.dispatch({
          changes: { from: 0, to: current.length, insert: nextCode },
          annotations:
            setOptions?.addToHistory === false ? Transaction.addToHistory.of(false) : undefined,
        });
      }
    },
    setSearchHighlights(ranges: EmbeddedSearchHighlightRange[]) {
      view.dispatch({ effects: setSearchHighlightsEffect.of(ranges) });
    },
    async setLanguage(nextLang: string) {
      const ext = await loadCodeMirrorLanguage(nextLang);
      view.dispatch({ effects: languageCompartment.reconfigure(ext) });
    },
    destroy() {
      view.destroy();
    },
  };
}
