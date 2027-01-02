import { AlignCenterVertical, ArrowUpCircle, Focus } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Tooltip } from "@/components/common/Tooltip";
import { formatShortcut } from "@/constants/shortcuts";
import { useI18n } from "@/i18n/useI18n";
import { useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { computeDownloadPercent, formatBytes, useUpdaterStore } from "@/stores/updaterStore";
import { computeDocumentStats } from "@/utils/document-metrics";

function SidebarToggleIcon({ active }: { active: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className="h-[14px] w-[14px]"
    >
      <circle cx="8" cy="8" r="5.6" stroke="currentColor" strokeWidth="1.4" />
      <circle cx="8" cy="8" r={active ? "2.6" : "2.1"} fill="currentColor" />
    </svg>
  );
}

function SourceModeIcon() {
  return (
    <svg
      width="16"
      height="14"
      viewBox="0 0 18 16"
      fill="none"
      aria-hidden="true"
      className="h-[14px] w-[16px]"
    >
      <path
        d="M5.6 4.4L2.1 8L5.6 11.6"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M10.4 3.4L7.6 12.6" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
      <path
        d="M12.4 4.4L15.9 8L12.4 11.6"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Statusbar() {
  const platform = useEditorStore((s) => s.platform);
  const wordCount = useEditorStore((s) => s.wordCount);
  const content = useEditorStore((s) => s.content);
  const lineEnding = useEditorStore((s) => s.lineEnding);
  const hasBom = useEditorStore((s) => s.hasBom);
  const saveStatus = useEditorStore((s) => s.saveStatus);
  const saveError = useEditorStore((s) => s.saveError);
  const mode = useEditorStore((s) => s.mode);
  const focusMode = useEditorStore((s) => s.focusMode);
  const typewriterMode = useEditorStore((s) => s.typewriterMode);
  const setLineEnding = useEditorStore((s) => s.setLineEnding);
  const toggleMode = useEditorStore((s) => s.toggleMode);
  const toggleFocusMode = useEditorStore((s) => s.toggleFocusMode);
  const toggleTypewriterMode = useEditorStore((s) => s.toggleTypewriterMode);

  const sidebarOpen = useSettingsStore((s) => s.sidebarOpen);
  const toggleSidebarOpen = useSettingsStore((s) => s.toggleSidebarOpen);
  const shortcutOverrides = useSettingsStore((s) => s.shortcutOverrides);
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

  const isMac = platform === "macos";
  const sidebarShortcut = formatShortcut("showSidebar", isMac, shortcutOverrides) || undefined;
  const sourceShortcut = formatShortcut("sourceMode", isMac, shortcutOverrides) || undefined;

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

  const activePillBg = "color-mix(in srgb, var(--taut-text) 7.5%, transparent)";
  const showLineEndingAtRest = hasBom || lineEnding === "crlf";

  return (
    <footer
      className="taut-no-print taut-chrome-bar group relative flex h-8 shrink-0 select-none items-center justify-between text-[11px] transition-colors"
      style={{
        backgroundColor: "var(--taut-bg)",
        color: "var(--taut-text-muted)",
      }}
    >
      {/* Bottom-left minimalist canvas corner controls */}
      <div className="flex h-full items-stretch">
        <Tooltip label={t("status.toggleSidebar")} shortcut={sidebarShortcut} placement="top-start">
          <button
            type="button"
            data-testid="status-sidebar-toggle"
            aria-label={t("status.toggleSidebar")}
            aria-pressed={sidebarOpen}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void toggleSidebarOpen()}
            style={{
              color: sidebarOpen ? "var(--taut-text)" : "var(--taut-text-muted)",
            }}
            className={`taut-hover flex h-full w-8 items-center justify-center transition-colors ${
              sidebarOpen ? "opacity-75 hover:opacity-100" : "opacity-60 hover:opacity-100"
            }`}
          >
            <SidebarToggleIcon active={sidebarOpen} />
          </button>
        </Tooltip>

        <Tooltip
          label={mode === "source" ? t("status.exitSourceMode") : t("status.enableSourceMode")}
          shortcut={sourceShortcut}
          placement="top-start"
        >
          <button
            type="button"
            data-testid="status-source-toggle"
            aria-label={
              mode === "source" ? t("status.exitSourceMode") : t("status.enableSourceMode")
            }
            aria-pressed={mode === "source"}
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleMode}
            style={{
              color: mode === "source" ? "var(--taut-text)" : "var(--taut-text-muted)",
              backgroundColor: mode === "source" ? activePillBg : undefined,
            }}
            className={`taut-hover flex h-full w-8 items-center justify-center transition-colors ${
              mode === "source" ? "opacity-90 hover:opacity-100" : "opacity-60 hover:opacity-100"
            }`}
          >
            <SourceModeIcon />
          </button>
        </Tooltip>

        {focusMode && (
          <Tooltip label={t("status.exitFocusMode")} placement="top-start">
            <button
              type="button"
              data-testid="status-focus-active"
              aria-label={t("status.exitFocusMode")}
              aria-pressed={true}
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleFocusMode}
              style={{
                color: "var(--taut-text)",
                backgroundColor: activePillBg,
              }}
              className="taut-hover my-1.5 ml-1.5 flex items-center gap-1 rounded px-1.5 text-[10.5px] opacity-75 transition-opacity hover:opacity-100"
            >
              <Focus className="h-3 w-3 shrink-0 opacity-80" />
              <span>{t("titlebar.focusMode")}</span>
            </button>
          </Tooltip>
        )}

        {typewriterMode && (
          <Tooltip label={t("status.exitTypewriterMode")} placement="top-start">
            <button
              type="button"
              data-testid="status-typewriter-active"
              aria-label={t("status.exitTypewriterMode")}
              aria-pressed={true}
              onMouseDown={(e) => e.preventDefault()}
              onClick={toggleTypewriterMode}
              style={{
                color: "var(--taut-text)",
                backgroundColor: activePillBg,
              }}
              className="taut-hover my-1.5 ml-1 flex items-center gap-1 rounded px-1.5 text-[10.5px] opacity-75 transition-opacity hover:opacity-100"
            >
              <AlignCenterVertical className="h-3 w-3 shrink-0 opacity-80" />
              <span>{t("titlebar.typewriterMode")}</span>
            </button>
          </Tooltip>
        )}
      </div>

      {/* Bottom-right quiet stats & status */}
      <div className="flex h-full items-center gap-1.5 pr-2.5">
        {saveStatus === "saving" && <span className="opacity-65">{t("status.saving")}</span>}
        {saveStatus === "saved" && <span className="opacity-60">{t("status.saved")}</span>}
        {saveStatus === "error" && (
          <span title={saveError ?? undefined} className="text-red-600">
            {t("status.saveError")}
          </span>
        )}

        {showUpdateBadge && availableVersion && (
          <Tooltip
            label={t("status.updateAvailableTitle", { version: availableVersion })}
            placement="top-end"
          >
            <button
              type="button"
              data-testid="status-update-badge"
              aria-label={t("status.updateAvailableTitle", { version: availableVersion })}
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
          </Tooltip>
        )}

        {hasBom && <span className="opacity-55">{t("status.bomIndicator")}</span>}

        <Tooltip label={t("status.toggleLineEnding")} placement="top-end">
          <button
            type="button"
            aria-label={t("status.toggleLineEnding")}
            onClick={handleToggleLineEnding}
            className={`taut-hover rounded px-1.5 py-0.5 uppercase transition-all duration-150 ${
              showLineEndingAtRest
                ? "opacity-60 hover:opacity-100"
                : "opacity-0 group-hover:opacity-60 hover:!opacity-100 focus-visible:opacity-90"
            }`}
          >
            {lineEnding}
          </button>
        </Tooltip>

        <div ref={statsContainerRef} className="relative flex h-full items-center">
          <button
            type="button"
            data-testid="status-stats-trigger"
            aria-haspopup="dialog"
            aria-expanded={statsOpen}
            onClick={() => setStatsOpen((prev) => !prev)}
            className="taut-hover flex items-center gap-2 rounded px-1.5 py-0.5 opacity-65 transition-all hover:opacity-100"
          >
            <span>{t("status.words", { count: wordCount })}</span>
          </button>

          {statsOpen && stats && (
            <div
              role="dialog"
              aria-label={t("status.statsTitle")}
              data-testid="status-stats-popover"
              className="taut-animate-popover absolute right-0 bottom-9 z-50 w-56 rounded-lg border p-3 text-xs"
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
      </div>
    </footer>
  );
}
