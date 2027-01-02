import {
  ArrowLeftToLine,
  ArrowRightToLine,
  CheckCheck,
  Copy,
  ExternalLink,
  FolderOpen,
  ListX,
  Plus,
  RotateCcw,
  X,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatShortcut, type ShortcutId } from "@/constants/shortcuts";
import { useAnyModalOpen } from "@/hooks/useAnyModalOpen";
import { useI18n } from "@/i18n/useI18n";
import {
  closeTabsByScopeWithGuard,
  closeTabWithGuard,
  reopenLastClosedTab,
} from "@/services/document-actions";
import { isTauriRuntime, openNewWindow, revealInExplorer } from "@/services/tauri-api";
import { useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";
import type { TabCloseScope } from "@/stores/tab-helpers";

interface TabContextMenuState {
  tabId: string;
  x: number;
  y: number;
}

const MENU_VIEWPORT_MARGIN = 8;
const DEFAULT_MENU_WIDTH = 224;
const DEFAULT_MENU_HEIGHT = 280;

export function TabBar() {
  const tabs = useEditorStore((s) => s.tabs);
  const activeTabId = useEditorStore((s) => s.activeTabId);
  const closedTabsCount = useEditorStore((s) => s.closedTabs.length);
  const platform = useEditorStore((s) => s.platform);
  const switchTab = useEditorStore((s) => s.switchTab);
  const openNewTab = useEditorStore((s) => s.openNewTab);
  const reorderTabs = useEditorStore((s) => s.reorderTabs);
  const showNotice = useEditorStore((s) => s.showNotice);
  const shortcutOverrides = useSettingsStore((s) => s.shortcutOverrides);
  const anyModalOpen = useAnyModalOpen();
  const { t } = useI18n();

  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<TabContextMenuState | null>(null);
  const [menuCoords, setMenuCoords] = useState<{ left: number; top: number }>({
    left: MENU_VIEWPORT_MARGIN,
    top: MENU_VIEWPORT_MARGIN,
  });
  const menuRef = useRef<HTMLDivElement | null>(null);
  const tablistRef = useRef<HTMLDivElement | null>(null);

  const isMac = platform === "macos";
  const sc = (id: ShortcutId) => formatShortcut(id, isMac, shortcutOverrides);

  const closeMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  useLayoutEffect(() => {
    if (!contextMenu) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const el = menuRef.current;
    const width = el ? el.offsetWidth : DEFAULT_MENU_WIDTH;
    const height = el ? el.offsetHeight : DEFAULT_MENU_HEIGHT;

    let left = contextMenu.x;
    if (left + width + MENU_VIEWPORT_MARGIN > vw) {
      left = contextMenu.x - width;
    }
    left = Math.max(MENU_VIEWPORT_MARGIN, Math.min(left, vw - width - MENU_VIEWPORT_MARGIN));

    let top = contextMenu.y;
    if (top + height + MENU_VIEWPORT_MARGIN > vh) {
      const flipped = contextMenu.y - height;
      top = flipped >= MENU_VIEWPORT_MARGIN ? flipped : vh - height - MENU_VIEWPORT_MARGIN;
    }
    top = Math.max(MENU_VIEWPORT_MARGIN, Math.min(top, vh - height - MENU_VIEWPORT_MARGIN));

    setMenuCoords({ left, top });
  }, [contextMenu]);

  useEffect(() => {
    if (!contextMenu) return;

    const handleMouseDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        closeMenu();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeMenu();
      }
    };
    const handleDismiss = () => closeMenu();

    window.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    window.addEventListener("resize", handleDismiss);
    window.addEventListener("blur", handleDismiss);

    return () => {
      window.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
      window.removeEventListener("resize", handleDismiss);
      window.removeEventListener("blur", handleDismiss);
    };
  }, [closeMenu, contextMenu]);

  useEffect(() => {
    if (anyModalOpen) {
      closeMenu();
    }
  }, [anyModalOpen, closeMenu]);

  useEffect(() => {
    const container = tablistRef.current;
    if (!container || !activeTabId) return;
    const activeEl = Array.from(container.querySelectorAll<HTMLElement>("[data-tab-id]")).find(
      (el) => el.dataset.tabId === activeTabId,
    );
    activeEl?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeTabId, tabs.length]);

  // Stay completely hidden when only a single document is open to preserve minimalist chrome.
  if (tabs.length <= 1) {
    return null;
  }

  const contextTabIndex = contextMenu ? tabs.findIndex((tab) => tab.id === contextMenu.tabId) : -1;
  const contextTab = contextTabIndex >= 0 ? tabs[contextTabIndex] : null;
  const hasLeftTabs = contextTabIndex > 0;
  const hasRightTabs = contextTabIndex >= 0 && contextTabIndex < tabs.length - 1;
  const hasOtherTabs = tabs.length > 1;
  const hasSavedTabs = tabs.some((tab) => !tab.isDirty);
  const desktopRuntime = isTauriRuntime();

  const handleCloseScope = (scope: TabCloseScope) => {
    if (!contextTab) return;
    const anchorId = contextTab.id;
    closeMenu();
    void closeTabsByScopeWithGuard(anchorId, scope, t);
  };

  const handleCopyPath = async (filePath: string) => {
    closeMenu();
    try {
      await navigator.clipboard.writeText(filePath);
      showNotice({ kind: "info", text: t("tabs.copiedPath") });
    } catch {
      // Clipboard may be unavailable in restricted headless environments.
    }
  };

  return (
    <div
      style={{
        backgroundColor: "color-mix(in srgb, var(--taut-bg-subtle) 65%, var(--taut-bg))",
        borderColor: "color-mix(in srgb, var(--taut-border) 42%, transparent)",
      }}
      className="taut-no-print flex h-8 shrink-0 select-none items-end border-b"
    >
      <div
        ref={tablistRef}
        role="tablist"
        aria-label={t("tabs.ariaLabel")}
        onContextMenu={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
          }
        }}
        onWheel={(e) => {
          const container = tablistRef.current;
          if (!container || container.scrollWidth <= container.clientWidth) return;
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            container.scrollLeft += e.deltaY;
          }
        }}
        className="taut-tab-scroll flex h-full min-w-0 flex-1 items-end gap-0.5 overflow-x-auto px-1.5"
      >
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          const isDropTarget = dropTargetId === tab.id && draggingId !== tab.id;
          const isContextTarget = contextTab?.id === tab.id;
          const label = tab.title ?? t("app.untitled");

          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={isActive}
              data-tab-id={tab.id}
              draggable
              title={tab.filePath ?? label}
              onDragStart={(e) => {
                closeMenu();
                setDraggingId(tab.id);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", tab.id);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                if (draggingId && draggingId !== tab.id) {
                  setDropTargetId(tab.id);
                }
              }}
              onDragLeave={() => {
                if (dropTargetId === tab.id) setDropTargetId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                const fromId = draggingId ?? e.dataTransfer.getData("text/plain");
                if (fromId && fromId !== tab.id) {
                  reorderTabs(fromId, tab.id);
                }
                setDraggingId(null);
                setDropTargetId(null);
              }}
              onDragEnd={() => {
                setDraggingId(null);
                setDropTargetId(null);
              }}
              onClick={() => switchTab(tab.id)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                setContextMenu({
                  tabId: tab.id,
                  x: e.clientX,
                  y: Math.max(e.clientY, rect.bottom + 3),
                });
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  closeMenu();
                  void closeTabWithGuard(tab.id, t);
                }
              }}
              style={{
                backgroundColor: isActive
                  ? "var(--taut-bg)"
                  : isContextTarget
                    ? "var(--taut-bg-hover)"
                    : "transparent",
                borderColor:
                  isDropTarget || isContextTarget
                    ? "color-mix(in srgb, var(--taut-accent) 70%, transparent)"
                    : isActive
                      ? "color-mix(in srgb, var(--taut-border) 55%, transparent)"
                      : "transparent",
                color: isActive ? "var(--taut-text)" : "var(--taut-text-muted)",
              }}
              className={`group relative flex h-7 max-w-48 min-w-24 shrink-0 cursor-pointer items-center gap-1.5 rounded-t-md border border-b-0 px-2.5 text-xs transition-colors ${
                isActive ? "font-medium" : "taut-hover"
              }`}
            >
              {isActive && (
                <span
                  className="pointer-events-none absolute inset-x-3 top-0 h-[1.5px] rounded-full"
                  style={{
                    backgroundColor: "color-mix(in srgb, var(--taut-text) 52%, transparent)",
                  }}
                />
              )}

              <span className="min-w-0 flex-1 truncate">{label}</span>

              {tab.isDirty && (
                <span
                  title={t("titlebar.unsavedChanges")}
                  className="h-1.5 w-1.5 shrink-0 rounded-full group-hover:hidden"
                  style={{ backgroundColor: "var(--taut-accent)" }}
                />
              )}

              <button
                type="button"
                title={t("tabs.closeTab")}
                aria-label={t("tabs.closeTab")}
                onClick={(e) => {
                  e.stopPropagation();
                  closeMenu();
                  void closeTabWithGuard(tab.id, t);
                }}
                className={`taut-hover flex h-4 w-4 shrink-0 items-center justify-center rounded transition-opacity ${
                  tab.isDirty
                    ? "hidden group-hover:flex"
                    : isActive
                      ? "opacity-60 hover:opacity-100"
                      : "opacity-0 group-hover:opacity-70 hover:!opacity-100"
                }`}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}
      </div>

      <div
        style={{
          borderColor: "color-mix(in srgb, var(--taut-border) 35%, transparent)",
        }}
        className="flex h-full shrink-0 items-center border-l px-1"
      >
        <button
          type="button"
          title={t("tabs.newTab")}
          aria-label={t("tabs.newTab")}
          data-testid="tab-new-button"
          onClick={openNewTab}
          style={{ color: "var(--taut-text-muted)" }}
          className="taut-hover flex h-6 w-6 items-center justify-center rounded transition-colors"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {contextTab && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={t("tabs.menuAria")}
          data-testid="tab-context-menu"
          onMouseDown={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
          style={{
            position: "fixed",
            left: menuCoords.left,
            top: menuCoords.top,
            backgroundColor: "var(--taut-bg)",
            borderColor: "var(--taut-border)",
            color: "var(--taut-text)",
            boxShadow: "var(--taut-shadow-popover)",
          }}
          className="taut-animate-popover z-50 min-w-[212px] rounded-lg border py-1 text-xs"
        >
          <button
            type="button"
            role="menuitem"
            data-testid="tab-menu-close"
            onClick={() => handleCloseScope("self")}
            className="flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left transition-colors taut-hover"
          >
            <span className="flex items-center gap-2">
              <X className="h-3.5 w-3.5 opacity-70" />
              <span>{t("tabs.close")}</span>
            </span>
            {contextTab.id === activeTabId && (
              <span className="font-mono text-[10.5px] opacity-50">{sc("closeTab")}</span>
            )}
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="tab-menu-close-others"
            disabled={!hasOtherTabs}
            onClick={() => handleCloseScope("others")}
            className={`flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors ${
              hasOtherTabs ? "taut-hover" : "cursor-not-allowed opacity-40"
            }`}
          >
            <ListX className="h-3.5 w-3.5 opacity-70" />
            <span>{t("tabs.closeOthers")}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="tab-menu-close-left"
            disabled={!hasLeftTabs}
            onClick={() => handleCloseScope("left")}
            className={`flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors ${
              hasLeftTabs ? "taut-hover" : "cursor-not-allowed opacity-40"
            }`}
          >
            <ArrowLeftToLine className="h-3.5 w-3.5 opacity-70" />
            <span>{t("tabs.closeLeft")}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="tab-menu-close-right"
            disabled={!hasRightTabs}
            onClick={() => handleCloseScope("right")}
            className={`flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors ${
              hasRightTabs ? "taut-hover" : "cursor-not-allowed opacity-40"
            }`}
          >
            <ArrowRightToLine className="h-3.5 w-3.5 opacity-70" />
            <span>{t("tabs.closeRight")}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="tab-menu-close-saved"
            disabled={!hasSavedTabs}
            onClick={() => handleCloseScope("saved")}
            className={`flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors ${
              hasSavedTabs ? "taut-hover" : "cursor-not-allowed opacity-40"
            }`}
          >
            <CheckCheck className="h-3.5 w-3.5 opacity-70" />
            <span>{t("tabs.closeSaved")}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="tab-menu-close-all"
            onClick={() => handleCloseScope("all")}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors taut-hover"
          >
            <XCircle className="h-3.5 w-3.5 opacity-70" />
            <span>{t("tabs.closeAll")}</span>
          </button>

          {contextTab.filePath && (
            <>
              <div className="my-1 border-t" style={{ borderColor: "var(--taut-border)" }} />

              <button
                type="button"
                role="menuitem"
                data-testid="tab-menu-copy-path"
                onClick={() => void handleCopyPath(contextTab.filePath!)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors taut-hover"
              >
                <Copy className="h-3.5 w-3.5 opacity-70" />
                <span>{t("tabs.copyPath")}</span>
              </button>

              {desktopRuntime && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="tab-menu-reveal"
                    onClick={() => {
                      const target = contextTab.filePath;
                      closeMenu();
                      if (target) void revealInExplorer(target);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors taut-hover"
                  >
                    <FolderOpen className="h-3.5 w-3.5 opacity-70" />
                    <span>{t("tabs.revealInExplorer")}</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    data-testid="tab-menu-new-window"
                    onClick={() => {
                      const target = contextTab.filePath;
                      closeMenu();
                      if (target) void openNewWindow(target);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-1.5 text-left transition-colors taut-hover"
                  >
                    <ExternalLink className="h-3.5 w-3.5 opacity-70" />
                    <span>{t("tabs.openInNewWindow")}</span>
                  </button>
                </>
              )}
            </>
          )}

          {closedTabsCount > 0 && (
            <>
              <div className="my-1 border-t" style={{ borderColor: "var(--taut-border)" }} />

              <button
                type="button"
                role="menuitem"
                data-testid="tab-menu-reopen"
                onClick={() => {
                  closeMenu();
                  void reopenLastClosedTab(t);
                }}
                className="flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left transition-colors taut-hover"
              >
                <span className="flex items-center gap-2">
                  <RotateCcw className="h-3.5 w-3.5 opacity-70" />
                  <span>{t("tabs.reopenClosedTab")}</span>
                </span>
                <span className="font-mono text-[10.5px] opacity-50">{sc("reopenClosedTab")}</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
