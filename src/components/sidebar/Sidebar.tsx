import { FolderTree, ListTree, Search } from "lucide-react";
import { lazy, Suspense, useRef, useState } from "react";
import { useI18n } from "@/i18n/useI18n";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import type { OutlineHeading } from "@/utils/outline";
import type { SectionDropPlacement } from "@/utils/section-reorder";
import { FileTree } from "./FileTree";
import { Outline } from "./Outline";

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

  return (
    <aside
      aria-hidden={!open}
      data-sidebar-open={open ? "true" : "false"}
      style={{
        width: open ? sidebarWidth : 0,
        opacity: open ? 1 : 0,
        backgroundColor: "var(--taut-bg-subtle)",
        borderColor: "color-mix(in srgb, var(--taut-border) 68%, transparent)",
        color: "var(--taut-text-muted)",
      }}
      className={`taut-no-print relative flex shrink-0 flex-col overflow-hidden text-xs ${
        open ? "border-r" : "pointer-events-none border-r-0"
      } ${resizing ? "" : "transition-[width,opacity] duration-150 ease-out"}`}
    >
      {open && (
        <>
          {/* Segmented Files / Outline / Search pill switcher */}
          <div className="flex h-10 shrink-0 items-center px-2">
            <div
              className="flex w-full items-center gap-0.5 rounded-md p-0.5"
              style={{
                backgroundColor: "color-mix(in srgb, var(--taut-border) 28%, transparent)",
              }}
            >
              {(
                [
                  { id: "files", icon: FolderTree, label: t("sidebar.tabFiles") },
                  { id: "outline", icon: ListTree, label: t("sidebar.tabOutline") },
                  { id: "search", icon: Search, label: t("sidebar.tabSearch") },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    style={{
                      backgroundColor: isActive ? "var(--taut-bg)" : "transparent",
                      color: isActive ? "var(--taut-text)" : "var(--taut-text-muted)",
                      boxShadow: isActive ? "0 1px 2px rgba(15, 23, 42, 0.08)" : "none",
                    }}
                    className="flex flex-1 items-center justify-center gap-1 rounded-[5px] py-1 text-[11px] font-medium transition-all"
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {activeTab === "files" && <FileTree />}
          {activeTab === "outline" && (
            <Outline onSelectHeading={onSelectHeading} onReorderSection={onReorderSection} />
          )}
          {activeTab === "search" && (
            <Suspense fallback={null}>
              <LazySearchPanel onSelectMatch={onSelectSearchMatch} />
            </Suspense>
          )}

          {/* Draggable width resize handle */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t("sidebar.resizeAria")}
            onMouseDown={handleResizeStart}
            className="absolute right-0 top-0 bottom-0 w-1 cursor-col-resize transition-colors hover:bg-[var(--taut-accent)]/40"
          />
        </>
      )}
    </aside>
  );
}
