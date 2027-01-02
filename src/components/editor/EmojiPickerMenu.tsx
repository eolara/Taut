import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/i18n/useI18n";
import { filterEmojiShortcodes, type EmojiEntry } from "@/utils/emoji-shortcodes";

export interface EmojiMenuPosition {
  from: number;
  to: number;
  query: string;
  anchorRect: {
    top: number;
    bottom: number;
    left: number;
  };
}

export interface EmojiPickerMenuProps {
  state: EmojiMenuPosition | null;
  onSelect: (emoji: string, range: { from: number; to: number }) => void;
  onClose: () => void;
}

const MENU_WIDTH = 220;
const VIEWPORT_MARGIN = 10;

export function EmojiPickerMenu({ state, onSelect, onClose }: EmojiPickerMenuProps) {
  const { t } = useI18n();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [coords, setCoords] = useState<{ left: number; top: number }>({
    left: VIEWPORT_MARGIN,
    top: VIEWPORT_MARGIN,
  });

  const items: EmojiEntry[] = useMemo(
    () => (state ? filterEmojiShortcodes(state.query, 8) : []),
    [state],
  );

  useEffect(() => {
    setSelectedIndex(0);
  }, [state?.query]);

  useLayoutEffect(() => {
    if (!state || items.length === 0) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const el = menuRef.current;
    const width = el ? el.offsetWidth : MENU_WIDTH;
    const height = el ? el.offsetHeight : 220;

    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(state.anchorRect.left, vw - width - VIEWPORT_MARGIN),
    );
    const spaceBelow = vh - state.anchorRect.bottom - VIEWPORT_MARGIN;
    const openAbove = spaceBelow < height && state.anchorRect.top > spaceBelow;
    const top = openAbove
      ? Math.max(VIEWPORT_MARGIN, state.anchorRect.top - height - 6)
      : Math.min(vh - height - VIEWPORT_MARGIN, state.anchorRect.bottom + 6);

    setCoords({ left, top });
  }, [state, items.length]);

  useEffect(() => {
    if (!state || items.length === 0) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
        return;
      }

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
        onSelect(chosen.emoji, { from: state.from, to: state.to });
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [items, onClose, onSelect, selectedIndex, state]);

  if (!state || items.length === 0) {
    return null;
  }

  return (
    <div
      ref={menuRef}
      role="listbox"
      aria-label={t("emoji.menuAria")}
      data-testid="emoji-picker-menu"
      data-taut-emoji-menu="true"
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
      className="taut-no-print taut-animate-popover z-50 w-[220px] overflow-hidden rounded-xl border p-1"
    >
      {items.map((item, idx) => {
        const active = idx === selectedIndex;
        return (
          <button
            key={item.shortcode}
            type="button"
            role="option"
            aria-selected={active}
            data-emoji-item={item.shortcode}
            onMouseEnter={() => setSelectedIndex(idx)}
            onClick={() => onSelect(item.emoji, { from: state.from, to: state.to })}
            style={{
              backgroundColor: active
                ? "color-mix(in srgb, var(--taut-accent) 12%, transparent)"
                : "transparent",
              color: "var(--taut-text)",
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors"
          >
            <span className="text-base leading-none">{item.emoji}</span>
            <span className="truncate font-mono text-[11.5px] opacity-85">:{item.shortcode}:</span>
          </button>
        );
      })}
    </div>
  );
}
