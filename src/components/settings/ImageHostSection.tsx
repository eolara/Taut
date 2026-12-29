import { CheckCircle2, CloudUpload, KeyRound, Loader2, PlugZap, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "@/i18n/useI18n";
import {
  batchUploadActiveDocumentImages,
  buildCurrentImageUploadConfig,
} from "@/services/image-upload-actions";
import {
  hasImageHostSecret,
  isTauriRuntime,
  setImageHostSecret,
  testImageHostConnection,
  type ImageHostProvider,
  type ImageHostSecretKey,
} from "@/services/tauri-api";
import { useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";

export function ImageHostSection() {
  const provider = useSettingsStore((s) => s.imageHostProvider);
  const autoUpload = useSettingsStore((s) => s.imageAutoUpload);
  const picgoEndpoint = useSettingsStore((s) => s.picgoEndpoint);
  const s3Endpoint = useSettingsStore((s) => s.s3Endpoint);
  const s3Region = useSettingsStore((s) => s.s3Region);
  const s3Bucket = useSettingsStore((s) => s.s3Bucket);
  const s3AccessKeyId = useSettingsStore((s) => s.s3AccessKeyId);
  const s3PublicBaseUrl = useSettingsStore((s) => s.s3PublicBaseUrl);
  const s3PathTemplate = useSettingsStore((s) => s.s3PathTemplate);
  const githubOwner = useSettingsStore((s) => s.githubOwner);
  const githubRepo = useSettingsStore((s) => s.githubRepo);
  const githubBranch = useSettingsStore((s) => s.githubBranch);
  const githubPathTemplate = useSettingsStore((s) => s.githubPathTemplate);
  const githubCustomDomain = useSettingsStore((s) => s.githubCustomDomain);
  const updateImageHostSettings = useSettingsStore((s) => s.updateImageHostSettings);

  const activeFilePath = useEditorStore((s) => s.filePath);
  const { t } = useI18n();

  const [hasS3Secret, setHasS3Secret] = useState(false);
  const [hasGithubToken, setHasGithubToken] = useState(false);
  const [secretDraft, setSecretDraft] = useState("");
  const [savingSecret, setSavingSecret] = useState(false);
  const [testing, setTesting] = useState(false);
  const [batchUploading, setBatchUploading] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    kind: "success" | "error";
    text: string;
  } | null>(null);

  const inTauri = isTauriRuntime();

  useEffect(() => {
    setSecretDraft("");
    setStatusMessage(null);
    if (!inTauri) return;
    let cancelled = false;
    void Promise.all([
      hasImageHostSecret("s3_secret_key").catch(() => false),
      hasImageHostSecret("github_token").catch(() => false),
    ]).then(([s3Ok, ghOk]) => {
      if (!cancelled) {
        setHasS3Secret(s3Ok);
        setHasGithubToken(ghOk);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [inTauri, provider]);

  const activeSecretKey: ImageHostSecretKey | null =
    provider === "s3" ? "s3_secret_key" : provider === "github" ? "github_token" : null;
  const activeSecretStored =
    provider === "s3" ? hasS3Secret : provider === "github" ? hasGithubToken : false;

  const handleSaveSecret = async (clear = false) => {
    if (!activeSecretKey || !inTauri) return;
    setSavingSecret(true);
    setStatusMessage(null);
    try {
      const value = clear ? "" : secretDraft.trim();
      await setImageHostSecret(activeSecretKey, value);
      const exists = !clear && value.length > 0;
      if (activeSecretKey === "s3_secret_key") setHasS3Secret(exists);
      if (activeSecretKey === "github_token") setHasGithubToken(exists);
      setSecretDraft("");
      setStatusMessage({
        kind: "success",
        text: exists ? t("settings.imageHostSecretSaved") : t("settings.imageHostSecretCleared"),
      });
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSavingSecret(false);
    }
  };

  const handleTestUpload = async () => {
    if (!inTauri || provider === "none") return;
    setTesting(true);
    setStatusMessage(null);
    try {
      const url = await testImageHostConnection(buildCurrentImageUploadConfig());
      setStatusMessage({
        kind: "success",
        text: t("settings.imageHostTestSuccess", { url }),
      });
    } catch (err) {
      setStatusMessage({
        kind: "error",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleBatchUpload = async () => {
    if (!inTauri || provider === "none" || !activeFilePath) return;
    setBatchUploading(true);
    setStatusMessage(null);
    try {
      const res = await batchUploadActiveDocumentImages();
      if (res.uploadedCount === 0 && res.failedCount === 0) {
        setStatusMessage({ kind: "success", text: t("settings.imageHostBatchNone") });
      } else if (res.failedCount > 0) {
        setStatusMessage({
          kind: "error",
          text: t("settings.imageHostBatchPartial", {
            uploaded: res.uploadedCount,
            failed: res.failedCount,
            reason: res.firstError ?? "",
          }),
        });
      } else {
        setStatusMessage({
          kind: "success",
          text: t("settings.imageHostBatchDone", { count: res.uploadedCount }),
        });
      }
    } finally {
      setBatchUploading(false);
    }
  };

  const inputStyle = {
    backgroundColor: "var(--taut-bg)",
    borderColor: "var(--taut-border)",
    color: "var(--taut-text)",
  };

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <label htmlFor="taut-image-host-provider" className="text-sm font-medium">
          {t("settings.imageHostTitle")}
        </label>
        <p className="text-xs leading-relaxed" style={{ color: "var(--taut-text-muted)" }}>
          {t("settings.imageHostDesc")}
        </p>
      </div>

      <select
        id="taut-image-host-provider"
        value={provider}
        onChange={(e) =>
          void updateImageHostSettings({ imageHostProvider: e.target.value as ImageHostProvider })
        }
        className="h-8 w-full rounded-md border px-2.5 text-xs leading-normal outline-none"
        style={inputStyle}
      >
        <option value="none">{t("settings.imageHostNone")}</option>
        <option value="picgo">{t("settings.imageHostPicgo")}</option>
        <option value="s3">{t("settings.imageHostS3")}</option>
        <option value="github">{t("settings.imageHostGithub")}</option>
      </select>

      {provider !== "none" && (
        <div
          className="space-y-3 rounded-lg border p-3 text-xs"
          style={{
            borderColor: "var(--taut-border)",
            backgroundColor: "var(--taut-bg-subtle)",
          }}
        >
          <label className="flex cursor-pointer items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="font-medium">{t("settings.imageAutoUploadLabel")}</div>
              <div className="text-[11px]" style={{ color: "var(--taut-text-muted)" }}>
                {t("settings.imageAutoUploadDesc")}
              </div>
            </div>
            <input
              type="checkbox"
              checked={autoUpload}
              onChange={(e) => void updateImageHostSettings({ imageAutoUpload: e.target.checked })}
              className="h-4 w-4 accent-blue-600"
            />
          </label>

          {provider === "picgo" && (
            <div className="space-y-1">
              <label className="block font-medium">{t("settings.imageHostPicgoEndpoint")}</label>
              <input
                type="text"
                value={picgoEndpoint}
                onChange={(e) => void updateImageHostSettings({ picgoEndpoint: e.target.value })}
                placeholder="http://127.0.0.1:36677/upload"
                style={inputStyle}
                className="h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
              />
            </div>
          )}

          {provider === "s3" && (
            <div className="grid grid-cols-2 gap-2">
              <div className="col-span-2 space-y-1">
                <label className="block font-medium">{t("settings.imageHostS3Endpoint")}</label>
                <input
                  type="text"
                  value={s3Endpoint}
                  onChange={(e) => void updateImageHostSettings({ s3Endpoint: e.target.value })}
                  placeholder="https://<account>.r2.cloudflarestorage.com"
                  style={inputStyle}
                  className="h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium">{t("settings.imageHostS3Bucket")}</label>
                <input
                  type="text"
                  value={s3Bucket}
                  onChange={(e) => void updateImageHostSettings({ s3Bucket: e.target.value })}
                  placeholder="my-assets"
                  style={inputStyle}
                  className="h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium">{t("settings.imageHostS3Region")}</label>
                <input
                  type="text"
                  value={s3Region}
                  onChange={(e) => void updateImageHostSettings({ s3Region: e.target.value })}
                  placeholder="auto"
                  style={inputStyle}
                  className="h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="col-span-2 space-y-1">
                <label className="block font-medium">{t("settings.imageHostS3AccessKey")}</label>
                <input
                  type="text"
                  value={s3AccessKeyId}
                  onChange={(e) => void updateImageHostSettings({ s3AccessKeyId: e.target.value })}
                  placeholder="AKIA…"
                  style={inputStyle}
                  className="h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium">{t("settings.imageHostPublicBase")}</label>
                <input
                  type="text"
                  value={s3PublicBaseUrl}
                  onChange={(e) =>
                    void updateImageHostSettings({ s3PublicBaseUrl: e.target.value })
                  }
                  placeholder="https://cdn.example.com"
                  style={inputStyle}
                  className="h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium">{t("settings.imageHostPathTemplate")}</label>
                <input
                  type="text"
                  value={s3PathTemplate}
                  onChange={(e) => void updateImageHostSettings({ s3PathTemplate: e.target.value })}
                  placeholder="taut/{year}/{month}/{hash}.{ext}"
                  style={inputStyle}
                  className="h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
            </div>
          )}

          {provider === "github" && (
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label className="block font-medium">{t("settings.imageHostGithubOwner")}</label>
                <input
                  type="text"
                  value={githubOwner}
                  onChange={(e) => void updateImageHostSettings({ githubOwner: e.target.value })}
                  placeholder="username"
                  style={inputStyle}
                  className="h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium">{t("settings.imageHostGithubRepo")}</label>
                <input
                  type="text"
                  value={githubRepo}
                  onChange={(e) => void updateImageHostSettings({ githubRepo: e.target.value })}
                  placeholder="image-bed"
                  style={inputStyle}
                  className="h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium">{t("settings.imageHostGithubBranch")}</label>
                <input
                  type="text"
                  value={githubBranch}
                  onChange={(e) => void updateImageHostSettings({ githubBranch: e.target.value })}
                  placeholder="main"
                  style={inputStyle}
                  className="h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium">{t("settings.imageHostPathTemplate")}</label>
                <input
                  type="text"
                  value={githubPathTemplate}
                  onChange={(e) =>
                    void updateImageHostSettings({ githubPathTemplate: e.target.value })
                  }
                  placeholder="images/{year}/{month}/{hash}.{ext}"
                  style={inputStyle}
                  className="h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="col-span-2 space-y-1">
                <label className="block font-medium">{t("settings.imageHostCustomDomain")}</label>
                <input
                  type="text"
                  value={githubCustomDomain}
                  onChange={(e) =>
                    void updateImageHostSettings({ githubCustomDomain: e.target.value })
                  }
                  placeholder="https://cdn.jsdelivr.net/gh/{owner}/{repo}@{branch}/{path}"
                  style={inputStyle}
                  className="h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
            </div>
          )}

          {activeSecretKey && (
            <div
              className="space-y-1.5 border-t pt-2.5"
              style={{ borderColor: "var(--taut-border)" }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-medium">
                  <KeyRound className="h-3.5 w-3.5 text-amber-500" />
                  {provider === "s3"
                    ? t("settings.imageHostS3Secret")
                    : t("settings.imageHostGithubToken")}
                </span>
                {activeSecretStored && (
                  <span className="flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-3 w-3" />
                    {t("settings.imageHostKeychainStored")}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="password"
                  autoComplete="off"
                  value={secretDraft}
                  onChange={(e) => setSecretDraft(e.target.value)}
                  placeholder={
                    activeSecretStored
                      ? t("settings.imageHostSecretReplacePlaceholder")
                      : t("settings.imageHostSecretPlaceholder")
                  }
                  style={inputStyle}
                  className="h-8 min-w-0 flex-1 rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
                <button
                  type="button"
                  disabled={!inTauri || savingSecret || !secretDraft.trim()}
                  onClick={() => void handleSaveSecret(false)}
                  className="h-8 shrink-0 rounded-md bg-blue-600 px-2.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-45"
                >
                  {t("link.save")}
                </button>
                {activeSecretStored && (
                  <button
                    type="button"
                    disabled={!inTauri || savingSecret}
                    onClick={() => void handleSaveSecret(true)}
                    title={t("settings.imageHostSecretClear")}
                    aria-label={t("settings.imageHostSecretClear")}
                    style={inputStyle}
                    className="taut-hover flex h-8 w-8 shrink-0 items-center justify-center rounded-md border disabled:opacity-45"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <p className="text-[11px]" style={{ color: "var(--taut-text-muted)" }}>
                {t("settings.imageHostKeychainHint")}
              </p>
            </div>
          )}

          {/* Action row: Test Connection & Batch Upload */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              disabled={!inTauri || testing || batchUploading}
              onClick={() => void handleTestUpload()}
              style={inputStyle}
              className="taut-hover flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium disabled:opacity-45"
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <PlugZap className="h-3.5 w-3.5" />
              )}
              <span>{t("settings.imageHostTestBtn")}</span>
            </button>

            <button
              type="button"
              disabled={!inTauri || !activeFilePath || batchUploading || testing}
              onClick={() => void handleBatchUpload()}
              style={inputStyle}
              className="taut-hover flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium disabled:opacity-45"
            >
              {batchUploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CloudUpload className="h-3.5 w-3.5" />
              )}
              <span>{t("settings.imageHostBatchBtn")}</span>
            </button>
          </div>

          {statusMessage && (
            <div
              className={`break-all rounded-md border px-2.5 py-2 text-[11px] leading-relaxed ${
                statusMessage.kind === "success"
                  ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-red-500/35 bg-red-500/10 text-red-600 dark:text-red-400"
              }`}
            >
              {statusMessage.text}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
