import { ArrowUpCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/i18n/useI18n";
import { useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { computeDownloadPercent, formatBytes, useUpdaterStore } from "@/stores/updaterStore";
import { computeDocumentStats } from "@/utils/document-metrics";

export function Statusbar() {
  const wordCount = useEditorStore((s) => s.wordCount);
  const lineCount = useEditorStore((s) => s.lineCount);
  const content = useEditorStore((s) => s.content);
  const lineEnding = useEditorStore((s) => s.lineEnding);
  const hasBom = useEditorStore((s) => s.hasBom);
  const saveStatus = useEditorStore((s) => s.saveStatus);
  const saveError = useEditorStore((s) => s.saveError);
  const setLineEnding = useEditorStore((s) => s.setLineEnding);
  const skippedUpdateVersion = useSettingsStore((s) => s.skippedUpdateVersion);

  const openUpdateModal = useUpdaterStore((s) => s.openModal);
  const updateStatus = useUpdaterStore((s) => s.status);
  const availableVersion = useUpdaterStore((s) => s.availableVersion);
  const dismissedVersion = useUpdaterStore((s) => s.dismissedVersion);
  const downloadedBytes = useUpdaterStore((s) => s.downloadedBytes);
  const totalBytes = useUpdaterStore((s) => s.totalBytes);

  const { t } = useI18n();
  const [statsOpen, setStatsOpen] = useState(false);
  const statsContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!statsOpen) return;
    const handleOutside = (event: MouseEvent) => {
      if (statsContainerRef.current && !statsContainerRef.current.contains(event.target as Node)) {
        setStatsOpen(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setStatsOpen(false);
      }
    };
    window.addEventListener("mousedown", handleOutside);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handleOutside);
      window.removeEventListener("keydown", handleKey);
    };
  }, [statsOpen]);

  // Compute full statistics lazily only while the popover is open so typing on huge docs stays O(1).
  const stats = useMemo(
    () => (statsOpen ? computeDocumentStats(content) : null),
    [content, statsOpen],
  );

  const showUpdateBadge =
    (updateStatus === "available" &&
      Boolean(availableVersion) &&
      dismissedVersion !== availableVersion &&
      skippedUpdateVersion !== availableVersion) ||
    updateStatus === "downloading" ||
    updateStatus === "installing";

  const downloadPercent = computeDownloadPercent(downloadedBytes, totalBytes);
  const downloadProgressLabel =
    downloadPercent !== null ? `${downloadPercent}%` : formatBytes(downloadedBytes);

  const handleToggleLineEnding = () => {
    setLineEnding(lineEnding === "lf" ? "crlf" : "lf");
  };

  return (
    <footer
      className="taut-no-print group relative flex h-6 shrink-0 select-none items-center justify-between border-t px-3 text-[11px] transition-colors"
      style={{
        backgroundColor: "var(--taut-bg)",
        borderColor: "color-mix(in srgb, var(--taut-border) 48%, transparent)",
        color: "var(--taut-text-muted)",
      }}
    >
      <div className="flex items-center gap-2 opacity-75 transition-opacity group-hover:opacity-100">
        <div ref={statsContainerRef} className="relative">
          <button
            type="button"
            data-testid="status-stats-trigger"
            aria-haspopup="dialog"
            aria-expanded={statsOpen}
            onClick={() => setStatsOpen((prev) => !prev)}
            className="flex items-center gap-2.5 rounded px-1.5 py-0.5 transition-colors taut-hover"
          >
            <span>{t("status.words", { count: wordCount })}</span>
            <span>{t("status.lines", { count: lineCount })}</span>
          </button>

          {statsOpen && stats && (
            <div
              role="dialog"
              aria-label={t("status.statsTitle")}
              data-testid="status-stats-popover"
              className="taut-animate-popover absolute bottom-7 left-0 z-50 w-56 rounded-lg border p-3 text-xs"
              style={{
                backgroundColor: "var(--taut-bg)",
                borderColor: "var(--taut-border)",
                color: "var(--taut-text)",
                boxShadow: "var(--taut-shadow-popover)",
              }}
            >
              <div
                className="mb-2 text-[11px] font-semibold"
                style={{ color: "var(--taut-text-muted)" }}
              >
                {t("status.statsTitle")}
              </div>
              <dl className="space-y-1.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <dt style={{ color: "var(--taut-text-muted)" }}>{t("status.statsWords")}</dt>
                  <dd className="font-mono font-medium">{stats.words.toLocaleString()}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt style={{ color: "var(--taut-text-muted)" }}>
                    {t("status.statsCharsWithSpaces")}
                  </dt>
                  <dd className="font-mono">{stats.charsWithSpaces.toLocaleString()}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt style={{ color: "var(--taut-text-muted)" }}>
                    {t("status.statsCharsNoSpaces")}
                  </dt>
                  <dd className="font-mono">{stats.charsWithoutSpaces.toLocaleString()}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt style={{ color: "var(--taut-text-muted)" }}>{t("status.statsParagraphs")}</dt>
                  <dd className="font-mono">{stats.paragraphs.toLocaleString()}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt style={{ color: "var(--taut-text-muted)" }}>{t("status.statsLines")}</dt>
                  <dd className="font-mono">{stats.lines.toLocaleString()}</dd>
                </div>
                <div
                  className="flex items-center justify-between gap-2 border-t pt-1.5"
                  style={{ borderColor: "var(--taut-border)" }}
                >
                  <dt style={{ color: "var(--taut-text-muted)" }}>{t("status.statsReadTime")}</dt>
                  <dd className="font-medium">
                    {stats.readingMinutes === 0
                      ? t("status.statsLessThanMinute")
                      : t("status.statsMinutes", { count: stats.readingMinutes })}
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </div>

        {saveStatus === "saving" && <span className="opacity-75">{t("status.saving")}</span>}
        {saveStatus === "saved" && <span className="opacity-75">{t("status.saved")}</span>}
        {saveStatus === "error" && (
          <span title={saveError ?? undefined} className="text-red-600">
            {t("status.saveError")}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2">
        {showUpdateBadge && availableVersion && (
          <button
            type="button"
            data-testid="status-update-badge"
            title={t("status.updateAvailableTitle", { version: availableVersion })}
            onClick={openUpdateModal}
            style={{
              color: "var(--taut-accent)",
              backgroundColor: "var(--taut-bg-hover)",
            }}
            className="flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition-opacity hover:opacity-85"
          >
            <ArrowUpCircle className="h-3 w-3 shrink-0" />
            <span>
              {updateStatus === "downloading"
                ? t("status.updateDownloading", { progress: downloadProgressLabel })
                : t("status.updateAvailable", { version: availableVersion })}
            </span>
          </button>
        )}

        <div className="flex items-center gap-2 opacity-75 transition-opacity group-hover:opacity-100">
          {hasBom && <span className="opacity-70">{t("status.bomIndicator")}</span>}

          <button
            type="button"
            title={t("status.toggleLineEnding")}
            onClick={handleToggleLineEnding}
            className="rounded px-1.5 py-0.5 uppercase transition-colors taut-hover"
          >
            {lineEnding}
          </button>
        </div>
      </div>
    </footer>
  );
}
