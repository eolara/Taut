import { ChevronRight } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/i18n/useI18n";
import { getExportFileName, type LastExportRecord } from "@/stores/exportHistoryStore";

export interface ExportSubmenuProps {
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAllMenus: () => void;
  lastExport: LastExportRecord | null;
  onExportPdf: () => void;
  onExportHtml: () => void;
  onExportPng: () => void;
  onExportPandoc: (format: "docx" | "epub") => void;
  onExportWithPrevious: () => void;
  onExportOverwritePrevious: () => void;
}

const SUBMENU_WIDTH = 248;
const VIEWPORT_MARGIN = 8;

export function ExportSubmenu({
  label,
  open,
  onOpenChange,
  onCloseAllMenus,
  lastExport,
  onExportPdf,
  onExportHtml,
  onExportPng,
  onExportPandoc,
  onExportWithPrevious,
  onExportOverwritePrevious,
}: ExportSubmenuProps) {
  const { t } = useI18n();

  const triggerRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 36, left: 248 });

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const updatePosition = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const left =
      rect.right + SUBMENU_WIDTH + VIEWPORT_MARGIN <= window.innerWidth
        ? rect.right - 2
        : Math.max(VIEWPORT_MARGIN, rect.left - SUBMENU_WIDTH + 2);
    const estimatedHeight = lastExport ? 260 : 190;
    const maxTop = Math.max(VIEWPORT_MARGIN, window.innerHeight - estimatedHeight);
    const top = Math.max(VIEWPORT_MARGIN, Math.min(rect.top - 4, maxTop));
    setPos({ top, left });
  }, [lastExport]);

  useEffect(() => {
    return () => clearCloseTimer();
  }, [clearCloseTimer]);

  useEffect(() => {
    if (!open) {
      clearCloseTimer();
      return;
    }
    updatePosition();
    const handleReposition = () => updatePosition();
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [clearCloseTimer, open, updatePosition]);

  const openSubmenu = () => {
    clearCloseTimer();
    updatePosition();
    onOpenChange(true);
  };

  const scheduleClose = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      onOpenChange(false);
    }, 160);
  };

  const runAndClose = (action: () => void) => {
    onCloseAllMenus();
    action();
  };

  const submenuPanel = open ? (
    <div
      role="menu"
      data-titlebar-submenu-panel="true"
      data-export-submenu-panel="true"
      data-testid="export-submenu-panel"
      onMouseEnter={openSubmenu}
      onMouseLeave={scheduleClose}
      style={{
        top: pos.top,
        left: pos.left,
        backgroundColor: "var(--taut-bg)",
        borderColor: "var(--taut-border)",
        color: "var(--taut-text)",
        boxShadow: "var(--taut-shadow-popover)",
      }}
      className="taut-animate-popover fixed z-[60] max-h-[70vh] w-[248px] overflow-y-auto rounded-md border py-1"
    >
      {lastExport && (
        <>
          <button
            type="button"
            role="menuitem"
            data-testid="export-previous-settings"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => runAndClose(onExportWithPrevious)}
            className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-xs transition-colors taut-hover"
          >
            <span className="truncate">
              {t("menu.exportWithPreviousFormat", { format: lastExport.format.toUpperCase() })}
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="export-overwrite-previous"
            title={lastExport.targetPath}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => runAndClose(onExportOverwritePrevious)}
            className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-xs transition-colors taut-hover"
          >
            <span className="truncate">
              {t("menu.exportOverwritePreviousFile", {
                file: getExportFileName(lastExport.targetPath),
              })}
            </span>
          </button>
          <div className="my-1 border-t" style={{ borderColor: "var(--taut-border)" }} />
        </>
      )}

      <button
        type="button"
        role="menuitem"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => runAndClose(onExportPdf)}
        className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-xs transition-colors taut-hover"
      >
        <span className="truncate">{t("menu.exportPdf")}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => runAndClose(onExportHtml)}
        className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-xs transition-colors taut-hover"
      >
        <span className="truncate">{t("menu.exportHtml")}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => runAndClose(onExportPng)}
        className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-xs transition-colors taut-hover"
      >
        <span className="truncate">{t("menu.exportPng")}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => runAndClose(() => onExportPandoc("docx"))}
        className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-xs transition-colors taut-hover"
      >
        <span className="truncate">{t("menu.exportDocx")}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => runAndClose(() => onExportPandoc("epub"))}
        className="flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-xs transition-colors taut-hover"
      >
        <span className="truncate">{t("menu.exportEpub")}</span>
      </button>
    </div>
  ) : null;

  return (
    <div ref={triggerRef} onMouseEnter={openSubmenu} onMouseLeave={scheduleClose}>
      <button
        type="button"
        role="menuitem"
        data-testid="export-submenu-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()}
        onClick={openSubmenu}
        style={{
          backgroundColor: open ? "var(--taut-bg-hover)" : "transparent",
        }}
        className="flex w-full items-center justify-between gap-4 px-3 py-1.5 text-left text-xs transition-colors taut-hover"
      >
        <span className="flex items-center gap-2 truncate">
          <span className="inline-block w-3 text-center text-[11px] opacity-80" />
          <span className="truncate">{label}</span>
        </span>
        <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
      </button>

      {submenuPanel && typeof document !== "undefined"
        ? createPortal(submenuPanel, document.body)
        : submenuPanel}
    </div>
  );
}
