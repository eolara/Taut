import { CheckCircle2, CloudUpload, KeyRound, Loader2, PlugZap, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Switch } from "@/components/common/Switch";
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

interface HostTextDraft {
  picgoEndpoint: string;
  s3Endpoint: string;
  s3Region: string;
  s3Bucket: string;
  s3AccessKeyId: string;
  s3PublicBaseUrl: string;
  s3PathTemplate: string;
  githubOwner: string;
  githubRepo: string;
  githubBranch: string;
  githubPathTemplate: string;
  githubCustomDomain: string;
}

const DRAFT_FLUSH_DEBOUNCE_MS = 350;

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

  const [draft, setDraft] = useState<HostTextDraft>({
    picgoEndpoint,
    s3Endpoint,
    s3Region,
    s3Bucket,
    s3AccessKeyId,
    s3PublicBaseUrl,
    s3PathTemplate,
    githubOwner,
    githubRepo,
    githubBranch,
    githubPathTemplate,
    githubCustomDomain,
  });
  const pendingPatchRef = useRef<Partial<HostTextDraft>>({});
  const flushTimerRef = useRef<number | null>(null);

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

  const flushPendingDraft = useCallback(() => {
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const patch = pendingPatchRef.current;
    if (Object.keys(patch).length === 0) {
      return Promise.resolve();
    }
    pendingPatchRef.current = {};
    return updateImageHostSettings(patch);
  }, [updateImageHostSettings]);

  const updateDraftField = useCallback(
    <K extends keyof HostTextDraft>(key: K, value: HostTextDraft[K]) => {
      setDraft((prev) => ({ ...prev, [key]: value }));
      pendingPatchRef.current = { ...pendingPatchRef.current, [key]: value };
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
      }
      flushTimerRef.current = window.setTimeout(() => {
        flushTimerRef.current = null;
        void flushPendingDraft();
      }, DRAFT_FLUSH_DEBOUNCE_MS);
    },
    [flushPendingDraft],
  );

  // Sync external store changes into local draft while preserving any unsaved fields.
  useEffect(() => {
    setDraft((prev) => ({
      picgoEndpoint:
        "picgoEndpoint" in pendingPatchRef.current ? prev.picgoEndpoint : picgoEndpoint,
      s3Endpoint: "s3Endpoint" in pendingPatchRef.current ? prev.s3Endpoint : s3Endpoint,
      s3Region: "s3Region" in pendingPatchRef.current ? prev.s3Region : s3Region,
      s3Bucket: "s3Bucket" in pendingPatchRef.current ? prev.s3Bucket : s3Bucket,
      s3AccessKeyId:
        "s3AccessKeyId" in pendingPatchRef.current ? prev.s3AccessKeyId : s3AccessKeyId,
      s3PublicBaseUrl:
        "s3PublicBaseUrl" in pendingPatchRef.current ? prev.s3PublicBaseUrl : s3PublicBaseUrl,
      s3PathTemplate:
        "s3PathTemplate" in pendingPatchRef.current ? prev.s3PathTemplate : s3PathTemplate,
      githubOwner: "githubOwner" in pendingPatchRef.current ? prev.githubOwner : githubOwner,
      githubRepo: "githubRepo" in pendingPatchRef.current ? prev.githubRepo : githubRepo,
      githubBranch: "githubBranch" in pendingPatchRef.current ? prev.githubBranch : githubBranch,
      githubPathTemplate:
        "githubPathTemplate" in pendingPatchRef.current
          ? prev.githubPathTemplate
          : githubPathTemplate,
      githubCustomDomain:
        "githubCustomDomain" in pendingPatchRef.current
          ? prev.githubCustomDomain
          : githubCustomDomain,
    }));
  }, [
    picgoEndpoint,
    s3Endpoint,
    s3Region,
    s3Bucket,
    s3AccessKeyId,
    s3PublicBaseUrl,
    s3PathTemplate,
    githubOwner,
    githubRepo,
    githubBranch,
    githubPathTemplate,
    githubCustomDomain,
  ]);

  // Flush any debounced draft on unmount so closing Preferences immediately never drops typed text.
  useEffect(() => {
    return () => {
      void flushPendingDraft();
    };
  }, [flushPendingDraft]);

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
    await flushPendingDraft();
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
    await flushPendingDraft();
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
        onChange={(e) => {
          void flushPendingDraft();
          void updateImageHostSettings({ imageHostProvider: e.target.value as ImageHostProvider });
        }}
        className="taut-input h-8 w-full rounded-md border px-2.5 text-xs leading-normal outline-none"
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
            <Switch
              checked={autoUpload}
              aria-label={t("settings.imageAutoUploadLabel")}
              onChange={(checked) => void updateImageHostSettings({ imageAutoUpload: checked })}
            />
          </label>

          {provider === "picgo" && (
            <div className="space-y-1">
              <label className="block font-medium">{t("settings.imageHostPicgoEndpoint")}</label>
              <input
                type="text"
                value={draft.picgoEndpoint}
                onChange={(e) => updateDraftField("picgoEndpoint", e.target.value)}
                onBlur={() => void flushPendingDraft()}
                placeholder="http://127.0.0.1:36677/upload"
                style={inputStyle}
                className="taut-input h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
              />
            </div>
          )}

          {provider === "s3" && (
            <div className="grid grid-cols-2 gap-2">
              <div className="col-span-2 space-y-1">
                <label className="block font-medium">{t("settings.imageHostS3Endpoint")}</label>
                <input
                  type="text"
                  value={draft.s3Endpoint}
                  onChange={(e) => updateDraftField("s3Endpoint", e.target.value)}
                  onBlur={() => void flushPendingDraft()}
                  placeholder="https://<account>.r2.cloudflarestorage.com"
                  style={inputStyle}
                  className="taut-input h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium">{t("settings.imageHostS3Bucket")}</label>
                <input
                  type="text"
                  value={draft.s3Bucket}
                  onChange={(e) => updateDraftField("s3Bucket", e.target.value)}
                  onBlur={() => void flushPendingDraft()}
                  placeholder="my-assets"
                  style={inputStyle}
                  className="taut-input h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium">{t("settings.imageHostS3Region")}</label>
                <input
                  type="text"
                  value={draft.s3Region}
                  onChange={(e) => updateDraftField("s3Region", e.target.value)}
                  onBlur={() => void flushPendingDraft()}
                  placeholder="auto"
                  style={inputStyle}
                  className="taut-input h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="col-span-2 space-y-1">
                <label className="block font-medium">{t("settings.imageHostS3AccessKey")}</label>
                <input
                  type="text"
                  value={draft.s3AccessKeyId}
                  onChange={(e) => updateDraftField("s3AccessKeyId", e.target.value)}
                  onBlur={() => void flushPendingDraft()}
                  placeholder="AKIA…"
                  style={inputStyle}
                  className="taut-input h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium">{t("settings.imageHostPublicBase")}</label>
                <input
                  type="text"
                  value={draft.s3PublicBaseUrl}
                  onChange={(e) => updateDraftField("s3PublicBaseUrl", e.target.value)}
                  onBlur={() => void flushPendingDraft()}
                  placeholder="https://cdn.example.com"
                  style={inputStyle}
                  className="taut-input h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium">{t("settings.imageHostPathTemplate")}</label>
                <input
                  type="text"
                  value={draft.s3PathTemplate}
                  onChange={(e) => updateDraftField("s3PathTemplate", e.target.value)}
                  onBlur={() => void flushPendingDraft()}
                  placeholder="taut/{year}/{month}/{hash}.{ext}"
                  style={inputStyle}
                  className="taut-input h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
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
                  value={draft.githubOwner}
                  onChange={(e) => updateDraftField("githubOwner", e.target.value)}
                  onBlur={() => void flushPendingDraft()}
                  placeholder="username"
                  style={inputStyle}
                  className="taut-input h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium">{t("settings.imageHostGithubRepo")}</label>
                <input
                  type="text"
                  value={draft.githubRepo}
                  onChange={(e) => updateDraftField("githubRepo", e.target.value)}
                  onBlur={() => void flushPendingDraft()}
                  placeholder="image-bed"
                  style={inputStyle}
                  className="taut-input h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium">{t("settings.imageHostGithubBranch")}</label>
                <input
                  type="text"
                  value={draft.githubBranch}
                  onChange={(e) => updateDraftField("githubBranch", e.target.value)}
                  onBlur={() => void flushPendingDraft()}
                  placeholder="main"
                  style={inputStyle}
                  className="taut-input h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium">{t("settings.imageHostPathTemplate")}</label>
                <input
                  type="text"
                  value={draft.githubPathTemplate}
                  onChange={(e) => updateDraftField("githubPathTemplate", e.target.value)}
                  onBlur={() => void flushPendingDraft()}
                  placeholder="images/{year}/{month}/{hash}.{ext}"
                  style={inputStyle}
                  className="taut-input h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
              </div>
              <div className="col-span-2 space-y-1">
                <label className="block font-medium">{t("settings.imageHostCustomDomain")}</label>
                <input
                  type="text"
                  value={draft.githubCustomDomain}
                  onChange={(e) => updateDraftField("githubCustomDomain", e.target.value)}
                  onBlur={() => void flushPendingDraft()}
                  placeholder="https://cdn.jsdelivr.net/gh/{owner}/{repo}@{branch}/{path}"
                  style={inputStyle}
                  className="taut-input h-8 w-full rounded-md border px-2.5 font-mono text-[11px] outline-none"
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
                  className="taut-input h-8 min-w-0 flex-1 rounded-md border px-2.5 font-mono text-[11px] outline-none"
                />
                <button
                  type="button"
                  disabled={!inTauri || savingSecret || !secretDraft.trim()}
                  onClick={() => void handleSaveSecret(false)}
                  className="taut-btn-primary h-8 shrink-0 rounded-md px-2.5 text-xs font-medium disabled:opacity-45"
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
