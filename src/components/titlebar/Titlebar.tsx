import { getCurrentWindow } from "@tauri-apps/api/window";
import { ChevronRight, Menu } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { EditorCommandId } from "@/components/editor/editor-commands";
import { useAnyModalOpen } from "@/hooks/useAnyModalOpen";
import { useI18n } from "@/i18n/useI18n";
import { isTauriRuntime, openNewWindow } from "@/services/tauri-api";
import { useEditorStore } from "@/stores/editorStore";
import { useExportHistoryStore } from "@/stores/exportHistoryStore";
import { useRecentStore } from "@/stores/recentStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { ExportSubmenu } from "./ExportSubmenu";
import { buildMenuGroups, type MenuGroupKey } from "./menu-config";
import { RecentSubmenu } from "./RecentSubmenu";
import { WindowControls } from "./WindowControls";

export interface TitlebarProps {
  onOpenFind: () => void;
  onOpenReplace: () => void;
  onOpenWorkspaceSearch: () => void;
  onExecuteCommand: (commandId: EditorCommandId) => void;
}

export function Titlebar({
  onOpenFind,
  onOpenReplace,
  onOpenWorkspaceSearch,
  onExecuteCommand,
}: TitlebarProps) {
  const platform = useEditorStore((s) => s.platform);
  const activeTabId = useEditorStore((s) => s.activeTabId);
  const tabsCount = useEditorStore((s) => s.tabs.length);
  const filePath = useEditorStore((s) => s.filePath);
  const title = useEditorStore((s) => s.title);
  const isDirty = useEditorStore((s) => s.isDirty);
  const focusMode = useEditorStore((s) => s.focusMode);
  const typewriterMode = useEditorStore((s) => s.typewriterMode);
  const mode = useEditorStore((s) => s.mode);
  const toggleMode = useEditorStore((s) => s.toggleMode);
  const toggleFocusMode = useEditorStore((s) => s.toggleFocusMode);
  const toggleTypewriterMode = useEditorStore((s) => s.toggleTypewriterMode);
  const showNotice = useEditorStore((s) => s.showNotice);
  const workspaceName = useWorkspaceStore((s) => s.tree?.name ?? null);

  const sidebarOpen = useSettingsStore((s) => s.sidebarOpen);
  const toggleSidebarOpen = useSettingsStore((s) => s.toggleSidebarOpen);
  const openSettings = useSettingsStore((s) => s.openSettings);
  const openAbout = useSettingsStore((s) => s.openAbout);
  const openQuickOpen = useSettingsStore((s) => s.openQuickOpen);
  const openPdfExport = useSettingsStore((s) => s.openPdfExport);
  const shortcutOverrides = useSettingsStore((s) => s.shortcutOverrides);
  const compactTitlebar = useSettingsStore((s) => s.compactTitlebar);
  const refreshRecent = useRecentStore((s) => s.refreshRecent);
  const exportRecords = useExportHistoryStore((s) => s.records);
  const lastExport =
    (filePath ? exportRecords[`file:${filePath}`] : undefined) ??
    exportRecords[`tab:${activeTabId}`] ??
    null;

  const { t, locale } = useI18n();

  const [isMaximized, setIsMaximized] = useState(false);
  const [openMenu, setOpenMenu] = useState<MenuGroupKey | null>(null);
  const [compactMenuOpen, setCompactMenuOpen] = useState(false);
  const [activeCompactGroup, setActiveCompactGroup] = useState<MenuGroupKey>("file");
  const [openSubmenu, setOpenSubmenu] = useState<"recent" | "export" | null>(null);
  const menubarRef = useRef<HTMLDivElement | null>(null);

  const isMac = platform === "macos";
  const useCompactMenu = !isMac && compactTitlebar;
  const inTauri = isTauriRuntime();
  const displayTitle = title ?? t("app.untitled");

  useEffect(() => {
    if (!inTauri) return;
    const prefix = isDirty ? "• " : "";
    void getCurrentWindow().setTitle(`${prefix}${displayTitle} — ${t("app.name")}`);
  }, [displayTitle, inTauri, isDirty, t]);

  useEffect(() => {
    if (!inTauri || isMac) return;
    const win = getCurrentWindow();
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void win.isMaximized().then((maximized) => {
      if (!disposed) {
        setIsMaximized(maximized);
      }
    });
    void win
      .onResized(() => {
        void win.isMaximized().then((maximized) => {
          if (!disposed) {
            setIsMaximized(maximized);
          }
        });
      })
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [inTauri, isMac]);

  const anyMenuOpen = Boolean(openMenu) || compactMenuOpen;
  const anyModalOpen = useAnyModalOpen();

  const closeAllMenus = useCallback(() => {
    setOpenSubmenu(null);
    setOpenMenu(null);
    setCompactMenuOpen(false);
  }, []);

  useEffect(() => {
    if (anyModalOpen) {
      closeAllMenus();
    }
  }, [anyModalOpen, closeAllMenus]);

  useEffect(() => {
    if (!anyMenuOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const insideMenubar = Boolean(
        menubarRef.current && target && menubarRef.current.contains(target),
      );
      const insideSubmenuPortal = Boolean(
        target?.closest?.('[data-titlebar-submenu-panel="true"]'),
      );
      if (!insideMenubar && !insideSubmenuPortal) {
        closeAllMenus();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeAllMenus();
      }
    };
    window.addEventListener("mousedown", handleOutsideClick);
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    window.addEventListener("resize", closeAllMenus);
    window.addEventListener("blur", closeAllMenus);
    return () => {
      window.removeEventListener("mousedown", handleOutsideClick);
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
      window.removeEventListener("resize", closeAllMenus);
      window.removeEventListener("blur", closeAllMenus);
    };
  }, [anyMenuOpen, closeAllMenus]);

  useEffect(() => {
    if (openMenu === "file" || (compactMenuOpen && activeCompactGroup === "file")) {
      void refreshRecent();
    } else {
      setOpenSubmenu(null);
    }
  }, [activeCompactGroup, compactMenuOpen, openMenu, refreshRecent]);

  const handleNewWindow = () => {
    closeAllMenus();
    void openNewWindow();
  };

  const showOutcomeNotice = (res: { ok: boolean; message: string; outputPath?: string }) => {
    if (res.message) {
      showNotice({
        kind: res.ok ? "success" : "error",
        text: res.message,
        revealPath: res.ok ? res.outputPath : undefined,
      });
    }
  };

  const handleExportHtml = () => {
    closeAllMenus();
    void import("@/services/export-actions")
      .then((m) => m.exportCurrentDocumentHtml(t))
      .then(showOutcomeNotice);
  };

  const handleExportPng = () => {
    closeAllMenus();
    void import("@/services/export-actions")
      .then((m) => m.exportCurrentDocumentPng(t))
      .then(showOutcomeNotice);
  };

  const handleExportWithPrevious = () => {
    closeAllMenus();
    void import("@/services/export-actions")
      .then((m) => m.exportWithPreviousSettings(t))
      .then(showOutcomeNotice);
  };

  const handleExportOverwritePrevious = () => {
    closeAllMenus();
    void import("@/services/export-actions")
      .then((m) => m.exportAndOverwritePrevious(t))
      .then(showOutcomeNotice);
  };

  const handleExportPandoc = (format: "docx" | "epub") => {
    closeAllMenus();
    void import("@/services/export-actions")
      .then((m) => m.exportCurrentDocumentPandoc(format, t))
      .then(showOutcomeNotice);
  };

  const handleImportPandoc = () => {
    closeAllMenus();
    void import("@/services/export-actions")
      .then((m) => m.importDocumentWithPandoc(t))
      .then(showOutcomeNotice);
  };

  const runAction = (fn: () => void) => {
    closeAllMenus();
    fn();
  };

  const runCmd = (commandId: EditorCommandId) => {
    closeAllMenus();
    onExecuteCommand(commandId);
  };

  const menuGroups = buildMenuGroups({
    t,
    locale,
    isMac,
    shortcutOverrides,
    sidebarOpen,
    mode,
    focusMode,
    typewriterMode,
    runAction,
    runCmd,
    onNewWindow: handleNewWindow,
    onImportPandoc: handleImportPandoc,
    onOpenFind,
    onOpenReplace,
    onOpenWorkspaceSearch,
    onOpenQuickOpen: openQuickOpen,
    onOpenSettings: openSettings,
    onOpenAbout: openAbout,
    onToggleSidebar: () => void toggleSidebarOpen(),
    onToggleMode: toggleMode,
    onToggleFocusMode: toggleFocusMode,
    onToggleTypewriterMode: toggleTypewriterMode,
  });

  const activeCompactMenuGroup =
    menuGroups.find((g) => g.key === activeCompactGroup) ?? menuGroups[0];

  const renderGroupItems = (group: (typeof menuGroups)[number]) =>
    group.items.map((item, idx) =>
      item.type === "separator" ? (
        <div
          key={`${group.key}-sep-${idx}`}
          className="my-1 border-t"
          style={{ borderColor: "var(--taut-border)" }}
        />
      ) : item.type === "recent-submenu" ? (
        <RecentSubmenu
          key={`${group.key}-recent-submenu`}
          label={item.label}
          open={openSubmenu === "recent"}
          onOpenChange={(next) =>
            setOpenSubmenu((prev) => (next ? "recent" : prev === "recent" ? null : prev))
          }
          onCloseAllMenus={closeAllMenus}
        />
      ) : item.type === "export-submenu" ? (
        <ExportSubmenu
          key={`${group.key}-export-submenu`}
          label={item.label}
          open={openSubmenu === "export"}
          onOpenChange={(next) =>
            setOpenSubmenu((prev) => (next ? "export" : prev === "export" ? null : prev))
          }
          onCloseAllMenus={closeAllMenus}
          lastExport={lastExport}
          onExportPdf={openPdfExport}
          onExportHtml={handleExportHtml}
          onExportPng={handleExportPng}
          onExportPandoc={handleExportPandoc}
          onExportWithPrevious={handleExportWithPrevious}
          onExportOverwritePrevious={handleExportOverwritePrevious}
        />
      ) : (
        <button
          key={`${group.key}-${item.label}`}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          onMouseDown={(e) => e.preventDefault()}
          onMouseEnter={() => {
            if (openSubmenu !== null) setOpenSubmenu(null);
          }}
          onClick={() => {
            if (!item.disabled) {
              item.action();
            }
          }}
          className={`flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left text-xs transition-colors ${
            item.disabled ? "cursor-default opacity-40" : "taut-hover"
          }`}
        >
          <span className="flex items-center gap-2 truncate">
            <span className="inline-block w-3 text-center text-[11px] opacity-80">
              {item.checked ? "✓" : ""}
            </span>
            <span className="truncate">{item.label}</span>
          </span>
          {item.shortcut && (
            <span className="shrink-0 font-mono text-[11px] opacity-50">{item.shortcut}</span>
          )}
        </button>
      ),
    );

  const showCenterDocTitle = tabsCount <= 1;

  return (
    <header
      data-compact-titlebar={useCompactMenu ? "true" : "false"}
      className="taut-no-print taut-chrome-bar relative flex h-9 shrink-0 select-none items-center justify-between border-b text-xs transition-colors"
      style={{
        backgroundColor: "var(--taut-bg)",
        borderColor: "color-mix(in srgb, var(--taut-border) 38%, transparent)",
        color: "var(--taut-text-muted)",
      }}
    >
      {/* Left: Clean Desktop Menu Bar (Win/Linux classic or compact) */}
      <div className={`flex items-center gap-0.5 ${isMac ? "pl-20" : "pl-1.5"}`}>
        {!isMac && useCompactMenu && (
          <div ref={menubarRef} className="relative">
            <button
              type="button"
              data-testid="compact-menu-trigger"
              aria-label={t("menu.ariaLabel")}
              title={t("menu.ariaLabel")}
              aria-haspopup="menu"
              aria-expanded={compactMenuOpen}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setCompactMenuOpen((prev) => !prev)}
              style={{
                backgroundColor: compactMenuOpen ? "var(--taut-bg-hover)" : "transparent",
                color: compactMenuOpen ? "var(--taut-text)" : "var(--taut-text-muted)",
              }}
              className="flex h-7 w-7 items-center justify-center rounded transition-colors taut-hover"
            >
              <Menu className="h-3.5 w-3.5" />
            </button>

            {compactMenuOpen && activeCompactMenuGroup && (
              <div
                role="menu"
                data-testid="compact-menu-popover"
                className="taut-animate-popover absolute left-0 top-8 z-50 flex max-h-[82vh] overflow-hidden rounded-lg border shadow-xl"
                style={{
                  backgroundColor: "var(--taut-bg)",
                  borderColor: "var(--taut-border)",
                  color: "var(--taut-text)",
                }}
              >
                <div
                  className="w-28 shrink-0 border-r py-1"
                  style={{
                    backgroundColor: "var(--taut-bg-subtle)",
                    borderColor: "var(--taut-border)",
                  }}
                >
                  {menuGroups.map((group) => {
                    const isActive = group.key === activeCompactMenuGroup.key;
                    return (
                      <button
                        key={group.key}
                        type="button"
                        role="menuitem"
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setActiveCompactGroup(group.key)}
                        onClick={() => setActiveCompactGroup(group.key)}
                        style={{
                          backgroundColor: isActive ? "var(--taut-bg-hover)" : "transparent",
                          color: isActive ? "var(--taut-text)" : "var(--taut-text-muted)",
                        }}
                        className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs font-medium transition-colors"
                      >
                        <span className="truncate">{group.label}</span>
                        <ChevronRight className="h-3 w-3 shrink-0 opacity-60" />
                      </button>
                    );
                  })}
                </div>
                <div className="max-h-[80vh] w-60 overflow-y-auto py-1">
                  {renderGroupItems(activeCompactMenuGroup)}
                </div>
              </div>
            )}
          </div>
        )}

        {!isMac && !useCompactMenu && (
          <div
            ref={menubarRef}
            role="menubar"
            aria-label={t("menu.ariaLabel")}
            className="flex items-center"
          >
            {menuGroups.map((group) => {
              const isOpen = openMenu === group.key;
              return (
                <div key={group.key} className="relative">
                  <button
                    type="button"
                    role="menuitem"
                    aria-haspopup="menu"
                    aria-expanded={isOpen}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setOpenMenu((prev) => (prev === group.key ? null : group.key))}
                    onMouseEnter={() => {
                      if (openMenu !== null && openMenu !== group.key) {
                        setOpenMenu(group.key);
                      }
                    }}
                    style={{
                      backgroundColor: isOpen ? "var(--taut-bg-hover)" : "transparent",
                      color: isOpen ? "var(--taut-text)" : "var(--taut-text-muted)",
                    }}
                    className="flex h-7 items-center rounded px-2 text-xs transition-colors taut-hover"
                  >
                    {group.label}
                  </button>

                  {isOpen && (
                    <div
                      role="menu"
                      className="taut-animate-popover absolute left-0 top-8 z-50 max-h-[82vh] w-60 overflow-y-auto rounded-md border py-1 shadow-xl"
                      style={{
                        backgroundColor: "var(--taut-bg)",
                        borderColor: "var(--taut-border)",
                        color: "var(--taut-text)",
                      }}
                    >
                      {renderGroupItems(group)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Draggable center document title (hidden when multi-tab bar already displays open docs) */}
      <div
        data-tauri-drag-region
        onDoubleClick={() => {
          if (inTauri) void getCurrentWindow().toggleMaximize();
        }}
        className="flex h-full min-w-0 flex-1 items-center justify-center gap-1.5 px-3"
        style={{ color: showCenterDocTitle ? "var(--taut-text)" : "var(--taut-text-muted)" }}
      >
        {showCenterDocTitle ? (
          <>
            <span
              data-tauri-drag-region
              data-testid="titlebar-doc-title"
              className="truncate text-[12px] font-medium opacity-85"
            >
              {displayTitle}
            </span>
            {isDirty && (
              <span
                title={t("titlebar.unsavedChanges")}
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: "var(--taut-accent)" }}
              />
            )}
          </>
        ) : (
          workspaceName && (
            <span
              data-tauri-drag-region
              data-testid="titlebar-workspace-name"
              className="truncate text-[11.5px] font-normal opacity-50"
            >
              {workspaceName}
            </span>
          )
        )}
      </div>

      <WindowControls
        isMac={isMac}
        isMaximized={isMaximized}
        onMinimize={() => {
          if (inTauri) void getCurrentWindow().minimize();
        }}
        onToggleMaximize={() => {
          if (inTauri) void getCurrentWindow().toggleMaximize();
        }}
        onClose={() => {
          if (inTauri) void getCurrentWindow().close();
        }}
      />
    </header>
  );
}
