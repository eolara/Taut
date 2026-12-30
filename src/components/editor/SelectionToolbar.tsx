import { Bold, Code, Eraser, Highlighter, Italic, Link2, Sigma, Strikethrough } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { useI18n } from "@/i18n/useI18n";
import type { EditorCommandId } from "./editor-commands";

export interface SelectionActiveMarks {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  highlight: boolean;
  inlineCode: boolean;
  link: boolean;
}

export interface SelectionToolbarState {
  anchorRect: {
    top: number;
    bottom: number;
    left: number;
    right: number;
  };
  marks: SelectionActiveMarks;
}

export interface SelectionToolbarProps {
  state: SelectionToolbarState | null;
  onExecute: (commandId: EditorCommandId) => void;
}

const VIEWPORT_MARGIN = 10;
const DEFAULT_BAR_WIDTH = 264;
const BAR_HEIGHT = 36;

export function SelectionToolbar({ state, onExecute }: SelectionToolbarProps) {
  const { t } = useI18n();
  const barRef = useRef<HTMLDivElement | null>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>({
    left: VIEWPORT_MARGIN,
    top: VIEWPORT_MARGIN,
  });

  useLayoutEffect(() => {
    if (!state) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = barRef.current?.offsetWidth || DEFAULT_BAR_WIDTH;
    const height = barRef.current?.offsetHeight || BAR_HEIGHT;

    const centerX = (state.anchorRect.left + state.anchorRect.right) / 2;
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(centerX - width / 2, vw - width - VIEWPORT_MARGIN),
    );

    const aboveTop = state.anchorRect.top - height - 8;
    const top =
      aboveTop >= 44
        ? aboveTop
        : Math.min(vh - height - VIEWPORT_MARGIN, state.anchorRect.bottom + 8);

    setCoords({ left, top });
  }, [state]);

  if (!state) {
    return null;
  }

  const buttonClass = (active?: boolean) =>
    `flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
      active ? "" : "taut-hover"
    }`;

  const buttonStyle = (active?: boolean) =>
    active
      ? {
          backgroundColor: "color-mix(in srgb, var(--taut-accent) 16%, transparent)",
          color: "var(--taut-accent)",
        }
      : { color: "var(--taut-text)" };

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label={t("selectionToolbar.ariaLabel")}
      data-testid="selection-toolbar"
      data-taut-selection-toolbar="true"
      onMouseDown={(e) => e.preventDefault()}
      style={{
        position: "fixed",
        left: coords.left,
        top: coords.top,
        backgroundColor: "var(--taut-bg)",
        borderColor: "var(--taut-border)",
        color: "var(--taut-text)",
        boxShadow: "var(--taut-shadow-popover)",
      }}
      className="taut-no-print taut-animate-popover z-50 flex items-center gap-0.5 rounded-lg border px-1 py-1"
    >
      <button
        type="button"
        data-testid="sel-btn-bold"
        aria-pressed={state.marks.bold}
        title={t("menu.bold")}
        aria-label={t("menu.bold")}
        onClick={() => onExecute("format.bold")}
        style={buttonStyle(state.marks.bold)}
        className={buttonClass(state.marks.bold)}
      >
        <Bold className="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        data-testid="sel-btn-italic"
        aria-pressed={state.marks.italic}
        title={t("menu.italic")}
        aria-label={t("menu.italic")}
        onClick={() => onExecute("format.italic")}
        style={buttonStyle(state.marks.italic)}
        className={buttonClass(state.marks.italic)}
      >
        <Italic className="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        data-testid="sel-btn-strike"
        aria-pressed={state.marks.strike}
        title={t("menu.strikethrough")}
        aria-label={t("menu.strikethrough")}
        onClick={() => onExecute("format.strikethrough")}
        style={buttonStyle(state.marks.strike)}
        className={buttonClass(state.marks.strike)}
      >
        <Strikethrough className="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        data-testid="sel-btn-highlight"
        aria-pressed={state.marks.highlight}
        title={t("menu.highlight")}
        aria-label={t("menu.highlight")}
        onClick={() => onExecute("format.highlight")}
        style={buttonStyle(state.marks.highlight)}
        className={buttonClass(state.marks.highlight)}
      >
        <Highlighter className="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        data-testid="sel-btn-code"
        aria-pressed={state.marks.inlineCode}
        title={t("menu.inlineCode")}
        aria-label={t("menu.inlineCode")}
        onClick={() => onExecute("format.inlineCode")}
        style={buttonStyle(state.marks.inlineCode)}
        className={buttonClass(state.marks.inlineCode)}
      >
        <Code className="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        data-testid="sel-btn-math"
        title={t("menu.inlineMath")}
        aria-label={t("menu.inlineMath")}
        onClick={() => onExecute("format.inlineMath")}
        style={buttonStyle(false)}
        className={buttonClass(false)}
      >
        <Sigma className="h-3.5 w-3.5" />
      </button>

      <div
        className="mx-0.5 h-4 w-px"
        style={{ backgroundColor: "var(--taut-border)" }}
        aria-hidden="true"
      />

      <button
        type="button"
        data-testid="sel-btn-link"
        aria-pressed={state.marks.link}
        title={t("menu.link")}
        aria-label={t("menu.link")}
        onClick={() => onExecute("format.link")}
        style={buttonStyle(state.marks.link)}
        className={buttonClass(state.marks.link)}
      >
        <Link2 className="h-3.5 w-3.5" />
      </button>

      <button
        type="button"
        data-testid="sel-btn-clear"
        title={t("menu.clearFormat")}
        aria-label={t("menu.clearFormat")}
        onClick={() => onExecute("format.clearFormat")}
        style={buttonStyle(false)}
        className={buttonClass(false)}
      >
        <Eraser className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
