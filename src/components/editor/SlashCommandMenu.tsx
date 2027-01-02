import {
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Image,
  Info,
  List,
  ListChecks,
  ListOrdered,
  ListTree,
  Minus,
  Quote,
  Sigma,
  Table,
  Workflow,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/i18n/useI18n";
import {
  filterSlashCommands,
  type SlashCommandItem,
  type SlashIconKey,
} from "@/utils/slash-commands";
import type { EditorCommandId } from "./editor-commands";

export interface SlashMenuPosition {
  from: number;
  to: number;
  query: string;
  anchorRect: {
    top: number;
    bottom: number;
    left: number;
  };
}

export interface SlashCommandMenuProps {
  state: SlashMenuPosition | null;
  onSelect: (commandId: EditorCommandId, range: { from: number; to: number }) => void;
  onClose: () => void;
}

const MENU_WIDTH = 264;
const VIEWPORT_MARGIN = 10;

function SlashCommandIcon({ icon }: { icon: SlashIconKey }) {
  const cls = "h-3.5 w-3.5 shrink-0 opacity-75";
  switch (icon) {
    case "h1":
      return <Heading1 className={cls} />;
    case "h2":
      return <Heading2 className={cls} />;
    case "h3":
      return <Heading3 className={cls} />;
    case "table":
      return <Table className={cls} />;
    case "code":
      return <Code2 className={cls} />;
    case "math":
      return <Sigma className={cls} />;
    case "mermaid":
      return <Workflow className={cls} />;
    case "callout":
      return <Info className={cls} />;
    case "bullet":
      return <List className={cls} />;
    case "ordered":
      return <ListOrdered className={cls} />;
    case "task":
      return <ListChecks className={cls} />;
    case "quote":
      return <Quote className={cls} />;
    case "toc":
      return <ListTree className={cls} />;
    case "hr":
      return <Minus className={cls} />;
    case "image":
      return <Image className={cls} />;
  }
}

export function SlashCommandMenu({ state, onSelect, onClose }: SlashCommandMenuProps) {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [coords, setCoords] = useState<{ left: number; top: number; maxHeight: number }>({
    left: VIEWPORT_MARGIN,
    top: VIEWPORT_MARGIN,
    maxHeight: 280,
  });

  const items: SlashCommandItem[] = useMemo(
    () => (state ? filterSlashCommands(state.query, (key) => t(key)) : []),
    [state, t],
  );

  // Reset highlighted index whenever the filter query changes.
  useEffect(() => {
    setSelectedIndex(0);
  }, [state?.query]);

  useLayoutEffect(() => {
    if (!state) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const el = menuRef.current;
    const width = el ? el.offsetWidth : MENU_WIDTH;
    const measuredHeight = el ? Math.min(el.scrollHeight, 296) : 260;

    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(state.anchorRect.left, vw - width - VIEWPORT_MARGIN),
    );

    const spaceBelow = vh - state.anchorRect.bottom - VIEWPORT_MARGIN;
    const spaceAbove = state.anchorRect.top - VIEWPORT_MARGIN;
    const openAbove = spaceBelow < Math.min(measuredHeight, 180) && spaceAbove > spaceBelow;

    const maxHeight = Math.max(140, Math.min(296, (openAbove ? spaceAbove : spaceBelow) - 6));
    const top = openAbove
      ? Math.max(VIEWPORT_MARGIN, state.anchorRect.top - Math.min(measuredHeight, maxHeight) - 6)
      : Math.min(vh - VIEWPORT_MARGIN - 80, state.anchorRect.bottom + 6);

    setCoords({ left, top, maxHeight });
  }, [state, items.length]);

  useEffect(() => {
    if (!state) return;
    const activeItem = menuRef.current?.querySelector<HTMLElement>(
      `[data-slash-index="${selectedIndex}"]`,
    );
    if (typeof activeItem?.scrollIntoView === "function") {
      activeItem.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex, state]);

  useEffect(() => {
    if (!state) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
        return;
      }

      if (items.length === 0) return;

      if (event.key === "ArrowDown") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setSelectedIndex((prev) => (prev + 1) % items.length);
        return;
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setSelectedIndex((prev) => (prev - 1 + items.length) % items.length);
        return;
      }

      if (event.key === "Enter" || event.key === "Tab") {
        const chosen = items[selectedIndex] ?? items[0];
        if (!chosen) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        onSelect(chosen.commandId, { from: state.from, to: state.to });
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [items, onClose, onSelect, selectedIndex, state]);

  if (!state) {
    return null;
  }

  return (
    <div
      ref={menuRef}
      role="listbox"
      aria-label={t("slash.menuAria")}
      data-testid="slash-command-menu"
      data-taut-slash-menu="true"
      onMouseDown={(e) => e.preventDefault()}
      style={{
        position: "fixed",
        left: coords.left,
        top: coords.top,
        maxHeight: coords.maxHeight,
        backgroundColor: "var(--taut-bg)",
        borderColor: "var(--taut-border)",
        color: "var(--taut-text)",
        boxShadow: "var(--taut-shadow-popover)",
      }}
      className="taut-no-print taut-animate-popover z-50 flex w-[264px] flex-col overflow-hidden rounded-xl border"
    >
      <div
        className="flex items-center justify-between border-b px-3 py-1.5 text-[11px]"
        style={{
          borderColor: "color-mix(in srgb, var(--taut-border) 65%, transparent)",
          color: "var(--taut-text-muted)",
        }}
      >
        <span className="font-medium">{t("slash.headerTitle")}</span>
        <span className="font-mono text-[10px] opacity-75">/{state.query}</span>
      </div>

      <div className="overflow-y-auto p-1">
        {items.length === 0 ? (
          <div
            className="px-3 py-4 text-center text-xs"
            style={{ color: "var(--taut-text-muted)" }}
          >
            {t("slash.noMatches")}
          </div>
        ) : (
          items.map((item, idx) => {
            const active = idx === selectedIndex;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={active}
                data-slash-index={idx}
                data-slash-item={item.id}
                onMouseEnter={() => setSelectedIndex(idx)}
                onClick={() => onSelect(item.commandId, { from: state.from, to: state.to })}
                style={{
                  backgroundColor: active
                    ? "color-mix(in srgb, var(--taut-accent) 12%, transparent)"
                    : "transparent",
                  color: "var(--taut-text)",
                }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left transition-colors"
              >
                <span
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border"
                  style={{
                    borderColor: active
                      ? "color-mix(in srgb, var(--taut-accent) 35%, transparent)"
                      : "var(--taut-border)",
                    backgroundColor: "var(--taut-bg-subtle)",
                    color: active ? "var(--taut-accent)" : "var(--taut-text-muted)",
                  }}
                >
                  <SlashCommandIcon icon={item.icon} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium leading-tight">
                    {t(item.labelKey)}
                  </div>
                  <div
                    className="truncate text-[10.5px] leading-snug"
                    style={{ color: "var(--taut-text-muted)" }}
                  >
                    {t(item.descKey)}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
