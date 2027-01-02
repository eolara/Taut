import { AlertTriangle, CheckCircle2, FolderOpen, Info, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/useI18n";
import { isTauriRuntime, revealInExplorer } from "@/services/tauri-api";
import { useEditorStore } from "@/stores/editorStore";

const AUTO_DISMISS_MS = 4500;

/**
 * Non-blocking bottom-right floating notification card for transient export/import/copy
 * feedback. Never shifts editor layout, pauses auto-dismiss on pointer hover, keeps
 * `loading` and `error` notices visible until resolved or dismissed, and offers one-click
 * "Reveal in Folder" for desktop export artifacts.
 */
export function NoticeToast() {
  const notice = useEditorStore((s) => s.notice);
  const showNotice = useEditorStore((s) => s.showNotice);
  const { t } = useI18n();
  const [hovered, setHovered] = useState(false);

  const shouldAutoDismiss =
    notice !== null && notice.kind !== "error" && notice.kind !== "loading" && !hovered;

  useEffect(() => {
    if (!shouldAutoDismiss) return;
    const timer = window.setTimeout(() => {
      showNotice(null);
    }, AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [notice, shouldAutoDismiss, showNotice]);

  useEffect(() => {
    if (!notice) {
      setHovered(false);
    }
  }, [notice]);

  if (!notice) {
    return null;
  }

  const isError = notice.kind === "error";
  const isLoading = notice.kind === "loading";
  const canReveal = Boolean(notice.revealPath && isTauriRuntime());

  const accentBg =
    notice.kind === "error"
      ? "rgba(239, 68, 68, 0.12)"
      : notice.kind === "success"
        ? "rgba(16, 185, 129, 0.12)"
        : "color-mix(in srgb, var(--taut-accent) 12%, transparent)";

  const iconColor =
    notice.kind === "error"
      ? "#ef4444"
      : notice.kind === "success"
        ? "#10b981"
        : "var(--taut-accent)";

  const handleReveal = () => {
    if (!notice.revealPath) return;
    void revealInExplorer(notice.revealPath).catch(() => undefined);
  };

  return (
    <aside
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      data-testid="notice-toast"
      data-notice-kind={notice.kind}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="taut-no-print taut-animate-toast pointer-events-auto w-[328px] max-w-[calc(100vw-2rem)] rounded-xl border p-3"
      style={{
        backgroundColor: "var(--taut-bg)",
        borderColor: isError ? "rgba(239, 68, 68, 0.35)" : "var(--taut-border)",
        color: "var(--taut-text)",
        boxShadow: "var(--taut-shadow-modal)",
      }}
    >
      <div className="flex items-start gap-2.5">
        <div
          className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg"
          style={{ backgroundColor: accentBg, color: iconColor }}
        >
          {isLoading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : isError ? (
            <AlertTriangle className="h-3.5 w-3.5" />
          ) : notice.kind === "success" ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : (
            <Info className="h-3.5 w-3.5" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="break-words text-xs leading-relaxed" title={notice.text}>
              {notice.text}
            </p>
            {!isLoading && (
              <button
                type="button"
                data-testid="notice-toast-close"
                aria-label={t("settings.close")}
                onClick={() => showNotice(null)}
                className="-mt-0.5 -mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors taut-hover"
                style={{ color: "var(--taut-text-muted)" }}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {canReveal && (
            <div className="mt-2 flex items-center justify-end">
              <button
                type="button"
                data-testid="notice-toast-reveal"
                onClick={handleReveal}
                style={{
                  borderColor: "var(--taut-border)",
                  backgroundColor: "var(--taut-bg-subtle)",
                  color: "var(--taut-text)",
                }}
                className="taut-hover inline-flex h-6 items-center gap-1.5 rounded-md border px-2 text-[11px] font-medium transition-colors"
              >
                <FolderOpen className="h-3 w-3 shrink-0 opacity-75" />
                <span>{t("notice.revealInFolder")}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
