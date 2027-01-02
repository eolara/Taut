import { Search } from "lucide-react";
import { lazy, Suspense, useRef, useState } from "react";
import { Tooltip } from "@/components/common/Tooltip";
import { useI18n } from "@/i18n/useI18n";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import type { OutlineHeading } from "@/utils/outline";
import type { SectionDropPlacement } from "@/utils/section-reorder";

const LazyFileTree = lazy(() => import("./FileTree").then((m) => ({ default: m.FileTree })));
const LazyOutline = lazy(() => import("./Outline").then((m) => ({ default: m.Outline })));
const LazySearchPanel = lazy(() =>
  import("./SearchPanel").then((m) => ({ default: m.SearchPanel })),
);

const MIN_SIDEBAR_WIDTH = 180;
const MAX_SIDEBAR_WIDTH = 480;

export interface SidebarProps {
  open: boolean;
  onSelectHeading: (heading: OutlineHeading) => void;
  onReorderSection?: (
    sourceIdx: number,
    targetIdx: number,
    placement: SectionDropPlacement,
  ) => void;
  onSelectSearchMatch: (path: string, line: number) => void;
}

export function Sidebar({
  open,
  onSelectHeading,
  onReorderSection,
  onSelectSearchMatch,
}: SidebarProps) {
  const activeTab = useWorkspaceStore((s) => s.activeTab);
  const setActiveTab = useWorkspaceStore((s) => s.setActiveTab);
  const sidebarWidth = useSettingsStore((s) => s.sidebarWidth);
  const setSidebarWidth = useSettingsStore((s) => s.setSidebarWidth);
  const commitSidebarWidth = useSettingsStore((s) => s.commitSidebarWidth);
  const { t } = useI18n();

  const draggingRef = useRef(false);
  const [resizing, setResizing] = useState(false);

  const handleResizeStart = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    draggingRef.current = true;
    setResizing(true);
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    let latestWidth = startWidth;

    const handleMove = (moveEvent: MouseEvent) => {
      if (!draggingRef.current) return;
      const delta = moveEvent.clientX - startX;
      latestWidth = Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, startWidth + delta));
      setSidebarWidth(latestWidth);
    };

    const handleUp = () => {
      draggingRef.current = false;
      setResizing(false);
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      void commitSidebarWidth(latestWidth);
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  };

  const isSearchActive = activeTab === "search";

  return (
    <aside
      aria-hidden={!open}
      data-sidebar-open={open ? "true" : "false"}
      style={{
        width: open ? sidebarWidth : 0,
        opacity: open ? 1 : 0,
        backgroundColor: "var(--taut-bg-subtle)",
        borderColor: "color-mix(in srgb, var(--taut-border) 42%, transparent)",
        color: "var(--taut-text-muted)",
      }}
      className={`taut-no-print relative flex shrink-0 flex-col overflow-hidden text-xs ${
        open ? "border-r" : "pointer-events-none border-r-0"
      } ${resizing ? "" : "transition-[width,opacity] duration-150 ease-out"}`}
    >
      {open && (
        <>
          {/* Minimalist underline header: Files | Outline + subtle Workspace Search icon */}
          <div
            className="flex h-10 shrink-0 items-stretch border-b px-2"
            style={{ borderColor: "color-mix(in srgb, var(--taut-border) 38%, transparent)" }}
          >
            <div className="flex min-w-0 flex-1 items-stretch">
              {(
                [
                  { id: "files", label: t("sidebar.tabFiles") },
                  { id: "outline", label: t("sidebar.tabOutline") },
                ] as const
              ).map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-sidebar-tab={tab.id}
                    aria-pressed={isActive}
                    onClick={() => setActiveTab(tab.id)}
                    style={{
                      color: isActive ? "var(--taut-text)" : "var(--taut-text-muted)",
                    }}
                    className={`relative flex flex-1 items-center justify-center text-[12.5px] transition-colors ${
                      isActive ? "font-semibold" : "font-normal opacity-75 hover:opacity-100"
                    }`}
                  >
                    <span className="truncate">{tab.label}</span>
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute right-5 bottom-0 left-5 h-[1.5px] rounded-full"
                        style={{
                          backgroundColor: "color-mix(in srgb, var(--taut-text) 78%, transparent)",
                        }}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <div className="flex shrink-0 items-center pl-1">
              <Tooltip label={t("sidebar.searchWorkspaceBtn")} placement="bottom">
                <button
                  type="button"
                  data-testid="sidebar-search-btn"
                  aria-label={t("sidebar.searchWorkspaceBtn")}
                  aria-pressed={isSearchActive}
                  onClick={() => setActiveTab(isSearchActive ? "files" : "search")}
                  style={{
                    color: isSearchActive ? "var(--taut-text)" : "var(--taut-text-muted)",
                    backgroundColor: isSearchActive
                      ? "color-mix(in srgb, var(--taut-text) 8%, transparent)"
                      : undefined,
                  }}
                  className="taut-hover flex h-7 w-7 items-center justify-center rounded-md opacity-75 transition-colors hover:opacity-100"
                >
                  <Search className="h-3.5 w-3.5" strokeWidth={1.6} />
                </button>
              </Tooltip>
            </div>
          </div>

          <Suspense fallback={null}>
            {activeTab === "files" && <LazyFileTree />}
            {activeTab === "outline" && (
              <LazyOutline onSelectHeading={onSelectHeading} onReorderSection={onReorderSection} />
            )}
            {activeTab === "search" && <LazySearchPanel onSelectMatch={onSelectSearchMatch} />}
          </Suspense>

          {/* Draggable width resize handle */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t("sidebar.resizeAria")}
            onMouseDown={handleResizeStart}
            className="absolute top-0 right-0 bottom-0 w-1 cursor-col-resize transition-colors hover:bg-[var(--taut-accent)]/40"
          />
        </>
      )}
    </aside>
  );
}
