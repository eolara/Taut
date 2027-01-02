import { ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Tooltip } from "@/components/common/Tooltip";
import { useI18n } from "@/i18n/useI18n";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import type { OutlineHeading } from "@/utils/outline";
import { buildVisibleOutlineItems, collectCollapsibleHeadingIndices } from "@/utils/outline-tree";
import { canDropOutlineSection, type SectionDropPlacement } from "@/utils/section-reorder";

const ROW_HEIGHT = 28;
const OVERSCAN_ROWS = 8;

export interface OutlineProps {
  onSelectHeading: (heading: OutlineHeading) => void;
  onReorderSection?: (
    sourceIdx: number,
    targetIdx: number,
    placement: SectionDropPlacement,
  ) => void;
}

function renderHighlightedText(text: string, start: number, length: number) {
  if (start < 0 || length <= 0) {
    return text;
  }
  const before = text.slice(0, start);
  const hit = text.slice(start, start + length);
  const after = text.slice(start + length);
  return (
    <>
      {before}
      <mark
        className="rounded-xs px-0.5 font-medium"
        style={{
          backgroundColor: "var(--taut-search-match-bg)",
          color: "var(--taut-text)",
        }}
      >
        {hit}
      </mark>
      {after}
    </>
  );
}

export function Outline({ onSelectHeading, onReorderSection }: OutlineProps) {
  const headings = useWorkspaceStore((s) => s.headings);
  const activeHeadingIndex = useWorkspaceStore((s) => s.activeHeadingIndex);
  const { t } = useI18n();

  const containerRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(500);
  const [query, setQuery] = useState("");
  const [selectedMatchPos, setSelectedMatchPos] = useState(0);
  const [collapsedSet, setCollapsedSet] = useState<Set<number>>(() => new Set());
  const [dragSourceIdx, setDragSourceIdx] = useState<number | null>(null);
  const [dropIndicator, setDropIndicator] = useState<{
    targetIdx: number;
    placement: SectionDropPlacement;
  } | null>(null);

  const isFiltering = query.trim().length > 0;

  const collapsibleIndices = useMemo(() => collectCollapsibleHeadingIndices(headings), [headings]);

  // Prune stale collapsed heading indices if document headings shrink.
  useEffect(() => {
    const valid = new Set(collapsibleIndices);
    setCollapsedSet((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<number>();
      for (const idx of prev) {
        if (valid.has(idx)) {
          next.add(idx);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [collapsibleIndices]);

  const { items: visibleModel, directMatchCount } = useMemo(
    () => buildVisibleOutlineItems(headings, collapsedSet, query),
    [collapsedSet, headings, query],
  );

  const directMatchPositions = useMemo(() => {
    if (!isFiltering) return [] as number[];
    const list: number[] = [];
    visibleModel.forEach((item, idx) => {
      if (item.isDirectMatch) list.push(idx);
    });
    return list;
  }, [isFiltering, visibleModel]);

  useEffect(() => {
    setSelectedMatchPos(0);
    setScrollTop(0);
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
  }, [query]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    setViewportHeight(el.clientHeight || 500);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setViewportHeight(entry.contentRect.height || 500);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [headings.length]);

  const toggleCollapseHeading = (headingIndex: number) => {
    setCollapsedSet((prev) => {
      const next = new Set(prev);
      if (next.has(headingIndex)) {
        next.delete(headingIndex);
      } else {
        next.add(headingIndex);
      }
      return next;
    });
  };

  const allCollapsed =
    collapsibleIndices.length > 0 && collapsibleIndices.every((idx) => collapsedSet.has(idx));

  const toggleCollapseAll = () => {
    if (allCollapsed) {
      setCollapsedSet(new Set());
    } else {
      setCollapsedSet(new Set(collapsibleIndices));
    }
  };

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      if (query) {
        setQuery("");
      } else {
        searchInputRef.current?.blur();
      }
      return;
    }
    if (directMatchPositions.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = (selectedMatchPos + 1) % directMatchPositions.length;
      setSelectedMatchPos(next);
      const rowIdx = directMatchPositions[next];
      if (containerRef.current) {
        const targetTop = rowIdx * ROW_HEIGHT;
        const viewTop = containerRef.current.scrollTop;
        const viewBottom = viewTop + viewportHeight;
        if (targetTop < viewTop || targetTop + ROW_HEIGHT > viewBottom) {
          containerRef.current.scrollTop = Math.max(0, targetTop - ROW_HEIGHT * 2);
        }
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const next =
        (selectedMatchPos - 1 + directMatchPositions.length) % directMatchPositions.length;
      setSelectedMatchPos(next);
      const rowIdx = directMatchPositions[next];
      if (containerRef.current) {
        const targetTop = rowIdx * ROW_HEIGHT;
        const viewTop = containerRef.current.scrollTop;
        if (targetTop < viewTop) {
          containerRef.current.scrollTop = Math.max(0, targetTop - ROW_HEIGHT);
        }
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      const rowIdx = directMatchPositions[selectedMatchPos] ?? directMatchPositions[0];
      const chosen = visibleModel[rowIdx];
      if (chosen) {
        onSelectHeading(chosen.heading);
      }
    }
  };

  if (headings.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-5 text-center text-xs opacity-60">
        {t("outline.empty")}
      </div>
    );
  }

  let minLevel = 6;
  for (let i = 0; i < headings.length; i += 1) {
    if (headings[i].level < minLevel) minLevel = headings[i].level;
  }

  const totalHeight = visibleModel.length * ROW_HEIGHT;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN_ROWS);
  const endIndex = Math.min(
    visibleModel.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN_ROWS,
  );
  const renderedRows = visibleModel.slice(startIndex, endIndex);

  const canDrag = Boolean(onReorderSection) && headings.length > 1 && !isFiltering;
  const keyboardFocusedRowIdx =
    isFiltering && directMatchPositions.length > 0
      ? (directMatchPositions[selectedMatchPos] ?? -1)
      : -1;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Quiet recessed outline search + collapse-all bar */}
      <div className="flex shrink-0 items-center gap-1 px-2 pt-2 pb-1">
        <div
          className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-transparent px-2 transition-colors focus-within:border-[var(--taut-border)] focus-within:bg-[var(--taut-bg)]"
          style={{
            backgroundColor: "color-mix(in srgb, var(--taut-text) 4.5%, transparent)",
          }}
        >
          <Search
            className="h-3 w-3 shrink-0 opacity-45"
            style={{ color: "var(--taut-text-muted)" }}
          />
          <input
            ref={searchInputRef}
            type="text"
            data-testid="outline-search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            placeholder={t("outline.searchPlaceholder")}
            aria-label={t("outline.searchPlaceholder")}
            style={{ color: "var(--taut-text)" }}
            className="min-w-0 flex-1 bg-transparent text-[11.5px] outline-none placeholder:opacity-50"
          />
          {isFiltering && (
            <>
              <span
                data-testid="outline-match-count"
                className="shrink-0 font-mono text-[10px] opacity-60"
                style={{ color: "var(--taut-text-muted)" }}
                title={t("outline.matchesCount", { count: directMatchCount })}
              >
                {directMatchCount}
              </span>
              <button
                type="button"
                aria-label={t("outline.clearSearch")}
                title={t("outline.clearSearch")}
                onClick={() => {
                  setQuery("");
                  searchInputRef.current?.focus();
                }}
                style={{ color: "var(--taut-text-muted)" }}
                className="taut-hover flex h-4 w-4 shrink-0 items-center justify-center rounded"
              >
                <X className="h-3 w-3" />
              </button>
            </>
          )}
        </div>

        {collapsibleIndices.length > 0 && !isFiltering && (
          <Tooltip
            label={allCollapsed ? t("outline.expandAll") : t("outline.collapseAll")}
            placement="bottom"
          >
            <button
              type="button"
              data-testid="outline-collapse-all"
              aria-label={allCollapsed ? t("outline.expandAll") : t("outline.collapseAll")}
              onClick={toggleCollapseAll}
              style={{ color: "var(--taut-text-muted)" }}
              className="taut-hover flex h-7 w-7 shrink-0 items-center justify-center rounded-md opacity-65 hover:opacity-100"
            >
              {allCollapsed ? (
                <ChevronsUpDown className="h-3.5 w-3.5" strokeWidth={1.6} />
              ) : (
                <ChevronsDownUp className="h-3.5 w-3.5" strokeWidth={1.6} />
              )}
            </button>
          </Tooltip>
        )}
      </div>

      {/* Heading tree viewport */}
      <nav
        ref={containerRef}
        aria-label={t("sidebar.tabOutline")}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        className="min-h-0 flex-1 overflow-y-auto px-1.5 py-1.5"
      >
        {visibleModel.length === 0 ? (
          <div className="px-3 py-6 text-center text-xs opacity-60">{t("outline.noMatches")}</div>
        ) : (
          <div className="relative w-full" style={{ height: totalHeight }}>
            {renderedRows.map((item, offset) => {
              const rowIndex = startIndex + offset;
              const { heading } = item;
              const isActive = heading.index === activeHeadingIndex;
              const isKeyboardFocus = rowIndex === keyboardFocusedRowIdx;
              const isDragging = dragSourceIdx === heading.index;
              const showTopLine =
                dropIndicator?.targetIdx === heading.index && dropIndicator.placement === "before";
              const showBottomLine =
                dropIndicator?.targetIdx === heading.index && dropIndicator.placement === "after";
              const depth = Math.max(0, heading.level - minLevel);
              const indentPx = depth * 12 + 6;

              return (
                <div
                  key={`${heading.index}-${heading.line}`}
                  draggable={canDrag}
                  data-outline-index={heading.index}
                  data-outline-active={isActive ? "true" : undefined}
                  onDragStart={(e) => {
                    if (!canDrag) return;
                    setDragSourceIdx(heading.index);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", String(heading.index));
                  }}
                  onDragOver={(e) => {
                    if (dragSourceIdx === null || !canDrag) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const placement: SectionDropPlacement =
                      e.clientY < rect.top + rect.height / 2 ? "before" : "after";
                    if (!canDropOutlineSection(headings, dragSourceIdx, heading.index, placement)) {
                      setDropIndicator(null);
                      return;
                    }
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    setDropIndicator({ targetIdx: heading.index, placement });
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragSourceIdx === null || !dropIndicator) {
                      setDragSourceIdx(null);
                      setDropIndicator(null);
                      return;
                    }
                    const src = dragSourceIdx;
                    const { targetIdx, placement } = dropIndicator;
                    setDragSourceIdx(null);
                    setDropIndicator(null);
                    if (canDropOutlineSection(headings, src, targetIdx, placement)) {
                      onReorderSection?.(src, targetIdx, placement);
                    }
                  }}
                  onDragEnd={() => {
                    setDragSourceIdx(null);
                    setDropIndicator(null);
                  }}
                  style={{
                    position: "absolute",
                    top: rowIndex * ROW_HEIGHT,
                    left: 0,
                    right: 0,
                    height: ROW_HEIGHT,
                    paddingLeft: indentPx,
                    paddingRight: 6,
                    color: "var(--taut-text)",
                    backgroundColor: isKeyboardFocus
                      ? "color-mix(in srgb, var(--taut-text) 11%, transparent)"
                      : isActive
                        ? "color-mix(in srgb, var(--taut-text) 7%, transparent)"
                        : undefined,
                    borderTop: showTopLine ? "2px solid var(--taut-accent)" : undefined,
                    borderBottom: showBottomLine ? "2px solid var(--taut-accent)" : undefined,
                  }}
                  className={`flex items-center gap-0.5 rounded text-xs transition-colors ${
                    isActive || isKeyboardFocus
                      ? "font-medium opacity-100"
                      : item.isAncestorContext
                        ? "opacity-45 taut-hover hover:opacity-85"
                        : "opacity-75 taut-hover hover:opacity-100"
                  } ${isDragging ? "opacity-40" : ""}`}
                >
                  {isActive && (
                    <span
                      aria-hidden="true"
                      data-testid="outline-active-indicator"
                      className="pointer-events-none absolute top-1/2 left-0 h-[14px] w-[2px] -translate-y-1/2 rounded-full"
                      style={{ backgroundColor: "var(--taut-accent)" }}
                    />
                  )}

                  {depth > 0 &&
                    Array.from({ length: depth }, (_, guideIdx) => (
                      <span
                        key={guideIdx}
                        aria-hidden="true"
                        className="pointer-events-none absolute top-0 bottom-0 w-px"
                        style={{
                          left: guideIdx * 12 + 12,
                          backgroundColor:
                            "color-mix(in srgb, var(--taut-border) 55%, transparent)",
                        }}
                      />
                    ))}

                  {item.hasChildren && !isFiltering ? (
                    <button
                      type="button"
                      data-outline-toggle={heading.index}
                      aria-label={t("outline.toggleSection")}
                      aria-expanded={!item.isCollapsed}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleCollapseHeading(heading.index);
                      }}
                      style={{ color: "var(--taut-text-muted)" }}
                      className="flex h-5 w-4 shrink-0 items-center justify-center rounded opacity-70 hover:opacity-100"
                    >
                      {item.isCollapsed ? (
                        <ChevronRight className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                    </button>
                  ) : (
                    <span className="w-4 shrink-0" aria-hidden="true" />
                  )}

                  <button
                    type="button"
                    onClick={() => onSelectHeading(heading)}
                    className={`min-w-0 flex-1 truncate py-1 text-left ${
                      heading.level === minLevel && !item.isAncestorContext ? "font-medium" : ""
                    }`}
                    title={canDrag ? `${heading.text} — ${t("outline.dragHint")}` : heading.text}
                  >
                    {renderHighlightedText(heading.text, item.matchStart, item.matchLength)}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </nav>
    </div>
  );
}
