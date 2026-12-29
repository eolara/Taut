import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownToLine,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  Columns2,
  MoreHorizontal,
  Rows2,
  Trash2,
  X,
} from "lucide-react";
import { useI18n } from "@/i18n/useI18n";
import type { EditorCommandId } from "./editor-commands";

export type TableAlignment = "left" | "center" | "right";

export interface TableToolbarPosition {
  /** Table right edge clamped inside the scroll viewport. */
  rightEdge: number;
  /** Safe left bound inside the scroll viewport. */
  minLeft: number;
  /** Table top edge in viewport coordinates. */
  tableTop: number;
  /** Safe top bound inside the scroll viewport. */
  minTop: number;
  activeAlign: TableAlignment;
}

export interface TableToolbarProps {
  position: TableToolbarPosition | null;
  expanded: boolean;
  onToggleExpanded: () => void;
  onExecute: (commandId: EditorCommandId) => void;
}

const TRIGGER_WIDTH = 28;
const EXPANDED_TOOLBAR_WIDTH = 340;

export function TableToolbar({
  position,
  expanded,
  onToggleExpanded,
  onExecute,
}: TableToolbarProps) {
  const { t } = useI18n();

  if (!position) {
    return null;
  }

  const preventFocusSteal = (e: React.MouseEvent) => e.preventDefault();

  if (!expanded) {
    const left = Math.max(position.minLeft, position.rightEdge - TRIGGER_WIDTH);
    const top = Math.max(position.minTop, position.tableTop - 26);

    return (
      <button
        type="button"
        data-testid="table-toolbar-trigger"
        data-taut-table-toolbar="true"
        aria-label={t("table.actionsTrigger")}
        aria-expanded={false}
        title={t("table.actionsTrigger")}
        onMouseDown={preventFocusSteal}
        onClick={onToggleExpanded}
        style={{
          left,
          top,
          backgroundColor: "var(--taut-bg)",
          borderColor: "var(--taut-border)",
          color: "var(--taut-text-muted)",
        }}
        className="taut-no-print taut-hover fixed z-40 flex h-[22px] w-7 items-center justify-center rounded-md border opacity-50 transition-opacity duration-150 hover:opacity-100 focus-visible:opacity-100"
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>
    );
  }

  const left = Math.max(position.minLeft, position.rightEdge - EXPANDED_TOOLBAR_WIDTH);
  const top = Math.max(position.minTop, position.tableTop - 36);

  return (
    <div
      role="toolbar"
      data-testid="table-toolbar"
      data-taut-table-toolbar="true"
      aria-label={t("table.toolbarAria")}
      style={{
        left,
        top,
        backgroundColor: "var(--taut-bg)",
        borderColor: "var(--taut-border)",
        color: "var(--taut-text-muted)",
        boxShadow: "var(--taut-shadow-popover)",
      }}
      className="taut-no-print taut-animate-popover fixed z-40 flex items-center gap-0.5 rounded-lg border px-1.5 py-1 text-xs"
    >
      {/* Row controls */}
      <button
        type="button"
        title={t("table.addRowBefore")}
        aria-label={t("table.addRowBefore")}
        onMouseDown={preventFocusSteal}
        onClick={() => onExecute("table.addRowBefore")}
        className="taut-hover flex h-6 w-6 items-center justify-center rounded"
      >
        <ArrowUpToLine className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title={t("table.addRowAfter")}
        aria-label={t("table.addRowAfter")}
        onMouseDown={preventFocusSteal}
        onClick={() => onExecute("table.addRowAfter")}
        className="taut-hover flex h-6 w-6 items-center justify-center rounded"
      >
        <ArrowDownToLine className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title={t("table.deleteRow")}
        aria-label={t("table.deleteRow")}
        onMouseDown={preventFocusSteal}
        onClick={() => onExecute("table.deleteRow")}
        className="taut-hover flex h-6 items-center gap-0.5 rounded px-1 text-[10px] hover:text-red-500"
      >
        <Rows2 className="h-3 w-3" />
        <span>×</span>
      </button>

      <div className="mx-1 h-4 w-px" style={{ backgroundColor: "var(--taut-border)" }} />

      {/* Column controls */}
      <button
        type="button"
        title={t("table.addColBefore")}
        aria-label={t("table.addColBefore")}
        onMouseDown={preventFocusSteal}
        onClick={() => onExecute("table.addColBefore")}
        className="taut-hover flex h-6 w-6 items-center justify-center rounded"
      >
        <ArrowLeftToLine className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title={t("table.addColAfter")}
        aria-label={t("table.addColAfter")}
        onMouseDown={preventFocusSteal}
        onClick={() => onExecute("table.addColAfter")}
        className="taut-hover flex h-6 w-6 items-center justify-center rounded"
      >
        <ArrowRightToLine className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        title={t("table.deleteCol")}
        aria-label={t("table.deleteCol")}
        onMouseDown={preventFocusSteal}
        onClick={() => onExecute("table.deleteCol")}
        className="taut-hover flex h-6 items-center gap-0.5 rounded px-1 text-[10px] hover:text-red-500"
      >
        <Columns2 className="h-3 w-3" />
        <span>×</span>
      </button>

      <div className="mx-1 h-4 w-px" style={{ backgroundColor: "var(--taut-border)" }} />

      {/* Alignment controls */}
      {(
        [
          {
            align: "left" as const,
            cmd: "table.alignLeft" as const,
            icon: AlignLeft,
            label: t("table.alignLeft"),
          },
          {
            align: "center" as const,
            cmd: "table.alignCenter" as const,
            icon: AlignCenter,
            label: t("table.alignCenter"),
          },
          {
            align: "right" as const,
            cmd: "table.alignRight" as const,
            icon: AlignRight,
            label: t("table.alignRight"),
          },
        ] as const
      ).map((item) => {
        const Icon = item.icon;
        const isActive = position.activeAlign === item.align;
        return (
          <button
            key={item.align}
            type="button"
            aria-pressed={isActive}
            title={item.label}
            aria-label={item.label}
            onMouseDown={preventFocusSteal}
            onClick={() => onExecute(item.cmd)}
            style={{
              backgroundColor: isActive ? "var(--taut-bg-hover)" : "transparent",
              color: isActive ? "var(--taut-accent)" : undefined,
            }}
            className="taut-hover flex h-6 w-6 items-center justify-center rounded"
          >
            <Icon className="h-3.5 w-3.5" />
          </button>
        );
      })}

      <div className="mx-1 h-4 w-px" style={{ backgroundColor: "var(--taut-border)" }} />

      {/* Delete whole table */}
      <button
        type="button"
        title={t("table.deleteTable")}
        aria-label={t("table.deleteTable")}
        onMouseDown={preventFocusSteal}
        onClick={() => onExecute("table.deleteTable")}
        className="flex h-6 w-6 items-center justify-center rounded text-red-500/80 hover:bg-red-500/10 hover:text-red-500"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>

      {/* Collapse back to subtle corner pill */}
      <button
        type="button"
        data-testid="table-toolbar-trigger"
        aria-label={t("table.actionsTrigger")}
        aria-expanded={true}
        title={t("settings.close")}
        onMouseDown={preventFocusSteal}
        onClick={onToggleExpanded}
        className="taut-hover flex h-6 w-5 items-center justify-center rounded opacity-70 hover:opacity-100"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
}
