import { AlertTriangle, CheckCircle2, Loader2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Switch } from "@/components/common/Switch";
import { useI18n } from "@/i18n/useI18n";
import { detectPandoc, isTauriRuntime, type PandocInfo } from "@/services/tauri-api";
import { useSettingsStore } from "@/stores/settingsStore";

export function ExportTab() {
  const pandocPath = useSettingsStore((s) => s.pandocPath);
  const setPandocPath = useSettingsStore((s) => s.setPandocPath);
  const pngForceLightPaper = useSettingsStore((s) => s.pngForceLightPaper);
  const setPngForceLightPaper = useSettingsStore((s) => s.setPngForceLightPaper);
  const { t } = useI18n();

  const [pandocDraft, setPandocDraft] = useState(pandocPath);
  const [pandocInfo, setPandocInfo] = useState<PandocInfo | null>(null);
  const [checkingPandoc, setCheckingPandoc] = useState(false);

  const runPandocCheck = useCallback((targetPath: string) => {
    setCheckingPandoc(true);
    void detectPandoc(targetPath)
      .then(setPandocInfo)
      .finally(() => setCheckingPandoc(false));
  }, []);

  useEffect(() => {
    setPandocDraft(pandocPath);
  }, [pandocPath]);

  useEffect(() => {
    if (!pandocInfo) {
      runPandocCheck(pandocPath);
    }
  }, [pandocInfo, pandocPath, runPandocCheck]);

  return (
    <div className="space-y-5">
      <div
        className="flex items-start justify-between gap-4 rounded-lg border p-3.5"
        style={{
          borderColor: "var(--taut-border)",
          backgroundColor: "var(--taut-bg-subtle)",
        }}
      >
        <div className="min-w-0 space-y-1">
          <div className="text-sm font-medium">{t("settings.pngForceLightPaperLabel")}</div>
          <p className="text-xs leading-relaxed" style={{ color: "var(--taut-text-muted)" }}>
            {t("settings.pngForceLightPaperDesc")}
          </p>
        </div>
        <Switch
          checked={pngForceLightPaper}
          aria-label={t("settings.pngForceLightPaperLabel")}
          data-testid="png-light-paper-toggle"
          onChange={(checked) => void setPngForceLightPaper(checked)}
          className="mt-0.5"
        />
      </div>

      <div className="space-y-4">
        <div className="space-y-1">
          <label htmlFor="taut-pandoc-path" className="text-sm font-medium">
            {t("settings.pandocPathLabel")}
          </label>
          <p className="text-xs leading-relaxed" style={{ color: "var(--taut-text-muted)" }}>
            {t("settings.pandocPathDesc")}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <input
            id="taut-pandoc-path"
            type="text"
            value={pandocDraft}
            onChange={(e) => setPandocDraft(e.target.value)}
            onBlur={() => void setPandocPath(pandocDraft.trim())}
            placeholder="pandoc"
            style={{
              backgroundColor: "var(--taut-bg)",
              borderColor: "var(--taut-border)",
              color: "var(--taut-text)",
            }}
            className="taut-input h-8 flex-1 rounded-md border px-2.5 font-mono text-xs outline-none"
          />
          <button
            type="button"
            disabled={checkingPandoc}
            onClick={() => {
              const trimmed = pandocDraft.trim();
              void setPandocPath(trimmed);
              runPandocCheck(trimmed);
            }}
            style={{ borderColor: "var(--taut-border)" }}
            className="taut-hover flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition-colors disabled:opacity-50"
          >
            {checkingPandoc && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>
              {checkingPandoc ? t("settings.pandocChecking") : t("settings.pandocDetect")}
            </span>
          </button>
        </div>

        {pandocInfo && (
          <div
            style={{ color: "var(--taut-text)" }}
            className={`flex items-start gap-2 rounded-md border p-3 text-xs leading-relaxed ${
              checkingPandoc
                ? "border-[var(--taut-border)] bg-[var(--taut-bg-subtle)]"
                : pandocInfo.available
                  ? "border-emerald-500/35 bg-emerald-500/10"
                  : "border-amber-500/35 bg-amber-500/10"
            }`}
          >
            {checkingPandoc ? (
              <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin opacity-70" />
            ) : pandocInfo.available ? (
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
            ) : (
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
            )}
            <div className="min-w-0 flex-1">
              {checkingPandoc
                ? t("settings.pandocChecking")
                : pandocInfo.available
                  ? t("settings.pandocAvailable", {
                      version: pandocInfo.version ?? "pandoc",
                    })
                  : !isTauriRuntime()
                    ? t("export.desktopOnly")
                    : (pandocInfo.error ?? t("export.pandocMissing"))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
