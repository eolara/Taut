import { AlertTriangle, Code2, Image, RefreshCw } from "lucide-react";
import { useI18n } from "@/i18n/useI18n";
import { openDocumentFromPath } from "@/services/document-actions";
import type { EditorMode } from "@/stores/editorStore";

export interface EditorBannersProps {
  externalConflict: { path: string; mtimeMs: number } | null;
  filePath: string | null;
  onDismissConflict: () => void;
  imageNotice: string | null;
  onDismissImageNotice: () => void;
  showAutoSourceBanner: boolean;
  showLargeDocPrompt: boolean;
  lineCount: number;
  onSwitchMode: (mode: EditorMode) => void;
  onDismissLargeDocBanner: () => void;
}

export function EditorBanners({
  externalConflict,
  filePath,
  onDismissConflict,
  imageNotice,
  onDismissImageNotice,
  showAutoSourceBanner,
  showLargeDocPrompt,
  lineCount,
  onSwitchMode,
  onDismissLargeDocBanner,
}: EditorBannersProps) {
  const { t } = useI18n();

  return (
    <>
      {externalConflict && filePath && (
        <div
          data-testid="external-conflict-banner"
          style={{ color: "var(--taut-text)" }}
          className="taut-no-print flex shrink-0 items-center justify-between gap-3 border-b border-amber-500/35 bg-amber-500/10 px-4 py-2 text-xs"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            <span>{t("conflict.externalModified")}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                void openDocumentFromPath(filePath, { forceReload: true });
              }}
              className="taut-btn-warn flex items-center gap-1 rounded border px-2.5 py-1 font-medium transition-colors"
            >
              <RefreshCw className="h-3 w-3" />
              <span>{t("conflict.reload")}</span>
            </button>
            <button
              type="button"
              onClick={onDismissConflict}
              style={{ borderColor: "var(--taut-border)" }}
              className="taut-hover rounded border px-2.5 py-1 font-medium transition-colors"
            >
              {t("conflict.keepCurrent")}
            </button>
          </div>
        </div>
      )}

      {imageNotice && (
        <div
          style={{ color: "var(--taut-text)" }}
          className="taut-no-print flex shrink-0 items-center justify-between gap-3 border-b border-amber-500/35 bg-amber-500/10 px-4 py-1.5 text-xs"
        >
          <div className="flex items-center gap-2">
            <Image className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            <span>{imageNotice}</span>
          </div>
          <button
            type="button"
            onClick={onDismissImageNotice}
            className="taut-hover rounded px-1.5 py-0.5"
          >
            {t("settings.close")}
          </button>
        </div>
      )}

      {showAutoSourceBanner && (
        <div
          style={{
            color: "var(--taut-text)",
            backgroundColor: "color-mix(in srgb, var(--taut-accent) 10%, transparent)",
            borderColor: "color-mix(in srgb, var(--taut-accent) 30%, transparent)",
          }}
          className="taut-no-print flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2 text-xs"
        >
          <div className="flex items-center gap-2">
            <Code2 className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--taut-accent)" }} />
            <span>{t("editor.largeFileAutoSource", { lines: lineCount })}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => onSwitchMode("wysiwyg")}
              style={{ borderColor: "var(--taut-border)" }}
              className="taut-hover rounded border px-2.5 py-1 font-medium"
            >
              {t("editor.switchToWysiwyg")}
            </button>
            <button
              type="button"
              onClick={onDismissLargeDocBanner}
              style={{ borderColor: "var(--taut-border)" }}
              className="taut-hover rounded border px-2 py-1"
            >
              {t("settings.close")}
            </button>
          </div>
        </div>
      )}

      {showLargeDocPrompt && (
        <div
          style={{
            color: "var(--taut-text)",
            backgroundColor: "color-mix(in srgb, var(--taut-accent) 10%, transparent)",
            borderColor: "color-mix(in srgb, var(--taut-accent) 30%, transparent)",
          }}
          className="taut-no-print flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2 text-xs"
        >
          <div className="flex items-center gap-2">
            <Code2 className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--taut-accent)" }} />
            <span>{t("editor.largeFileHint", { lines: lineCount })}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => onSwitchMode("source")}
              className="taut-btn-primary rounded px-2.5 py-1 font-medium"
            >
              {t("editor.switchToSource")}
            </button>
            <button
              type="button"
              onClick={onDismissLargeDocBanner}
              style={{ borderColor: "var(--taut-border)" }}
              className="taut-hover rounded border px-2 py-1"
            >
              {t("settings.close")}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
