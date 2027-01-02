import { emit, listen, type UnlistenFn } from "@tauri-apps/api/event";
import { LazyStore } from "@tauri-apps/plugin-store";
import { create } from "zustand";
import {
  getDefaultShortcutTemplate,
  isShortcutCustomizable,
  normalizeShortcutTemplate,
  UNBOUND_SHORTCUT,
  type ShortcutId,
  type ShortcutOverrides,
} from "@/constants/shortcuts";
import { resolveLocale, type Locale, type LocaleSetting } from "@/i18n";
import {
  isTauriRuntime,
  syncNativeLocale,
  syncNativeMenuShortcuts,
  type ImageSaveStrategy,
  type PdfExportPreset,
} from "@/services/tauri-api";
import {
  applyActiveTheme,
  detectSystemPrefersDark,
  isDarkBuiltinThemeId,
  isLightBuiltinThemeId,
  normalizeThemeId,
  resolveEditorFontFamilyCss,
  resolveEditorMonoFamilyCss,
  resolveEffectiveThemeId,
  sanitizeFontFamilySetting,
} from "@/services/theme-manager";
import {
  ALLOWED_AUTOSAVE_DELAYS,
  clampSettingNumber,
  mergeSettingsPatch,
  parseLocalStorageEventPatch,
  readLocalSettings,
  readTauriStoreSettings,
  SETTING_KEYS,
  writeLocalSettings,
  writeTauriStoreSettings,
  type FileListSort,
  type FileListViewMode,
  type SettingKey,
  type SyncedSettingsPayload,
} from "./settings-schema";

export { ALLOWED_AUTOSAVE_DELAYS };
export type SettingsTab = "general" | "appearance" | "images" | "export" | "shortcuts";

const STORE_FILE = "settings.json";
const SETTINGS_SYNC_EVENT = "settings:synced";

let tauriStore: LazyStore | null = null;

function getTauriStore(): LazyStore | null {
  if (!isTauriRuntime()) {
    return null;
  }
  if (!tauriStore) {
    tauriStore = new LazyStore(STORE_FILE);
  }
  return tauriStore;
}

function applyDocumentLang(locale: Locale): void {
  if (typeof document !== "undefined") {
    document.documentElement.lang = locale;
  }
}

function applyTypographyFlags(cjkAutoSpace: boolean, firstLineIndent: boolean): void {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.cjkAutospace = cjkAutoSpace ? "true" : "false";
  document.documentElement.dataset.firstLineIndent = firstLineIndent ? "true" : "false";
}

function applyTypographyVars(
  fontSize: number,
  maxWidth: number,
  lineHeight = 1.75,
  fontFamily = "theme",
  monoFamily = "default",
): void {
  if (typeof document === "undefined") return;
  const rootStyle = document.documentElement.style;
  rootStyle.setProperty("--taut-editor-font-size", `${fontSize}px`);
  rootStyle.setProperty("--taut-editor-max-width", `${maxWidth}px`);
  rootStyle.setProperty("--taut-editor-line-height", String(lineHeight));

  const bodyCss = resolveEditorFontFamilyCss(fontFamily);
  if (bodyCss) {
    rootStyle.setProperty("--taut-user-font-sans", bodyCss);
  } else {
    rootStyle.removeProperty("--taut-user-font-sans");
  }

  const monoCss = resolveEditorMonoFamilyCss(monoFamily);
  if (monoCss) {
    rootStyle.setProperty("--taut-user-font-mono", monoCss);
  } else {
    rootStyle.removeProperty("--taut-user-font-mono");
  }
}

async function persistAndBroadcast(payload: SyncedSettingsPayload, locale: Locale): Promise<void> {
  writeLocalSettings(payload);
  const store = getTauriStore();
  if (store) {
    try {
      await writeTauriStoreSettings(store, payload);
    } catch {
      // Keep localStorage copy even if store persistence fails.
    }
    await emit(SETTINGS_SYNC_EVENT, payload).catch(() => undefined);
    await syncNativeLocale(locale).catch(() => undefined);
  }
}

const initialSynced = readLocalSettings();
const initialLocale = resolveLocale(initialSynced.localeSetting);
const initialSystemPrefersDark = detectSystemPrefersDark();
const initialEffectiveThemeId = resolveEffectiveThemeId({
  themeId: initialSynced.themeId,
  followSystemTheme: initialSynced.followSystemTheme,
  lightThemeId: initialSynced.lightThemeId,
  darkThemeId: initialSynced.darkThemeId,
  systemPrefersDark: initialSystemPrefersDark,
});

applyDocumentLang(initialLocale);
applyTypographyVars(
  initialSynced.editorFontSize,
  initialSynced.editorMaxWidth,
  initialSynced.editorLineHeight,
  initialSynced.editorFontFamily,
  initialSynced.editorMonoFamily,
);
applyTypographyFlags(initialSynced.cjkAutoSpace, initialSynced.firstLineIndent);
void applyActiveTheme(initialEffectiveThemeId);

interface SettingsStoreState extends SyncedSettingsPayload {
  locale: Locale;
  systemPrefersDark: boolean;
  initialized: boolean;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  aboutOpen: boolean;
  quickOpenOpen: boolean;
  pdfExportOpen: boolean;
  initSettings: () => Promise<void>;
  setLocaleSetting: (setting: LocaleSetting) => Promise<void>;
  setAutoSaveEnabled: (enabled: boolean) => Promise<void>;
  setAutoSaveDelayMs: (delayMs: number) => Promise<void>;
  setSidebarWidth: (width: number) => void;
  commitSidebarWidth: (width: number) => Promise<void>;
  setSidebarOpen: (open: boolean) => Promise<void>;
  toggleSidebarOpen: () => Promise<void>;
  setFileListViewMode: (mode: FileListViewMode) => Promise<void>;
  setFileListSort: (sort: FileListSort, asc?: boolean) => Promise<void>;
  toggleFileListSortOrder: () => Promise<void>;
  setShowHiddenFiles: (enabled: boolean) => Promise<void>;
  setSpellcheckEnabled: (enabled: boolean) => Promise<void>;
  setAutoPairSymbols: (enabled: boolean) => Promise<void>;
  setThemeId: (themeId: string) => Promise<void>;
  setFollowSystemTheme: (enabled: boolean) => Promise<void>;
  setLightThemeId: (themeId: string) => Promise<void>;
  setDarkThemeId: (themeId: string) => Promise<void>;
  syncSystemColorScheme: (prefersDark: boolean) => Promise<void>;
  setImageSaveStrategy: (strategy: ImageSaveStrategy) => Promise<void>;
  setEditorFontSize: (fontSize: number) => Promise<void>;
  setEditorMaxWidth: (maxWidth: number) => Promise<void>;
  setEditorLineHeight: (lineHeight: number) => Promise<void>;
  setEditorFontFamily: (fontFamily: string) => Promise<void>;
  setEditorMonoFamily: (monoFamily: string) => Promise<void>;
  setCjkAutoSpace: (enabled: boolean) => Promise<void>;
  setFirstLineIndent: (enabled: boolean) => Promise<void>;
  applyTypographyDensityPreset: (preset: {
    editorFontSize: number;
    editorLineHeight: number;
    editorMaxWidth: number;
  }) => Promise<void>;
  setCompactTitlebar: (enabled: boolean) => Promise<void>;
  setInlineSyntaxReveal: (enabled: boolean) => Promise<void>;
  setSelectionToolbar: (enabled: boolean) => Promise<void>;
  setPandocPath: (path: string) => Promise<void>;
  setAutoCheckUpdates: (enabled: boolean) => Promise<void>;
  setSkippedUpdateVersion: (version: string | null) => Promise<void>;
  setRestoreLastSession: (enabled: boolean) => Promise<void>;
  setOpenFilesInNewTab: (enabled: boolean) => Promise<void>;
  setPngForceLightPaper: (enabled: boolean) => Promise<void>;
  updatePdfPreset: (patch: Partial<PdfExportPreset>) => Promise<void>;
  updateImageHostSettings: (
    patch: Partial<
      Pick<
        SyncedSettingsPayload,
        | "imageHostProvider"
        | "imageAutoUpload"
        | "picgoEndpoint"
        | "s3Endpoint"
        | "s3Region"
        | "s3Bucket"
        | "s3AccessKeyId"
        | "s3PublicBaseUrl"
        | "s3PathTemplate"
        | "githubOwner"
        | "githubRepo"
        | "githubBranch"
        | "githubPathTemplate"
        | "githubCustomDomain"
      >
    >,
  ) => Promise<void>;
  setShortcutOverride: (
    id: ShortcutId,
    binding: string | null,
    options?: { isMac?: boolean; replaceConflictId?: ShortcutId | null },
  ) => Promise<void>;
  resetShortcutOverride: (id: ShortcutId) => Promise<void>;
  resetAllShortcuts: () => Promise<void>;
  applyExternalSettings: (payload: Partial<SyncedSettingsPayload>) => void;
  openSettings: (tab?: SettingsTab) => void;
  setSettingsTab: (tab: SettingsTab) => void;
  closeSettings: () => void;
  toggleSettings: () => void;
  openAbout: () => void;
  closeAbout: () => void;
  openQuickOpen: () => void;
  closeQuickOpen: () => void;
  toggleQuickOpen: () => void;
  openPdfExport: () => void;
  closePdfExport: () => void;
}

function snapshotSynced(state: SettingsStoreState): SyncedSettingsPayload {
  const out = {} as Record<SettingKey, unknown>;
  for (const key of SETTING_KEYS) {
    out[key] = state[key];
  }
  return out as unknown as SyncedSettingsPayload;
}

export const useSettingsStore = create<SettingsStoreState>((set, get) => {
  const updateSynced = async (patch: Partial<SyncedSettingsPayload>) => {
    set(patch);
    const next = get();
    await persistAndBroadcast(snapshotSynced(next), next.locale);
  };

  return {
    ...initialSynced,
    themeId: initialEffectiveThemeId,
    locale: initialLocale,
    systemPrefersDark: initialSystemPrefersDark,
    initialized: false,
    settingsOpen: false,
    settingsTab: "general",
    aboutOpen: false,
    quickOpenOpen: false,
    pdfExportOpen: false,

    initSettings: async () => {
      const local = readLocalSettings();
      const store = getTauriStore();
      const resolved = store ? await readTauriStoreSettings(store, local) : local;

      const locale = resolveLocale(resolved.localeSetting);
      applyDocumentLang(locale);
      applyTypographyVars(
        resolved.editorFontSize,
        resolved.editorMaxWidth,
        resolved.editorLineHeight,
        resolved.editorFontFamily,
        resolved.editorMonoFamily,
      );
      applyTypographyFlags(resolved.cjkAutoSpace, resolved.firstLineIndent);
      const systemPrefersDark = detectSystemPrefersDark();
      const effectiveThemeId = resolveEffectiveThemeId({
        themeId: resolved.themeId,
        followSystemTheme: resolved.followSystemTheme,
        lightThemeId: resolved.lightThemeId,
        darkThemeId: resolved.darkThemeId,
        systemPrefersDark,
      });
      await applyActiveTheme(effectiveThemeId);
      const normalizedResolved = { ...resolved, themeId: effectiveThemeId };
      writeLocalSettings(normalizedResolved);
      void syncNativeLocale(locale).catch(() => undefined);
      void syncNativeMenuShortcuts(resolved.shortcutOverrides).catch(() => undefined);
      set({ ...normalizedResolved, locale, systemPrefersDark, initialized: true });
    },

    setLocaleSetting: async (localeSetting) => {
      const locale = resolveLocale(localeSetting);
      applyDocumentLang(locale);
      set({ localeSetting, locale });
      await persistAndBroadcast(snapshotSynced(get()), locale);
    },

    setAutoSaveEnabled: (autoSaveEnabled) => updateSynced({ autoSaveEnabled }),
    setAutoSaveDelayMs: (autoSaveDelayMs) => updateSynced({ autoSaveDelayMs }),

    setSidebarWidth: (width) => set({ sidebarWidth: clampSettingNumber(width, 180, 480) }),
    commitSidebarWidth: (width) =>
      updateSynced({ sidebarWidth: clampSettingNumber(width, 180, 480) }),

    setSidebarOpen: (sidebarOpen) => updateSynced({ sidebarOpen }),
    toggleSidebarOpen: () => get().setSidebarOpen(!get().sidebarOpen),
    setFileListViewMode: (fileListViewMode) => updateSynced({ fileListViewMode }),
    setFileListSort: (fileListSort, asc) => {
      const nextAsc = asc !== undefined ? asc : fileListSort === "name";
      return updateSynced({ fileListSort, fileListSortAsc: nextAsc });
    },
    toggleFileListSortOrder: () => updateSynced({ fileListSortAsc: !get().fileListSortAsc }),
    setShowHiddenFiles: (showHiddenFiles) => updateSynced({ showHiddenFiles }),
    setSpellcheckEnabled: (spellcheckEnabled) => updateSynced({ spellcheckEnabled }),
    setAutoPairSymbols: (autoPairSymbols) => updateSynced({ autoPairSymbols }),

    setThemeId: async (rawThemeId) => {
      const normalized = normalizeThemeId(rawThemeId);
      const state = get();

      if (state.followSystemTheme) {
        if (isLightBuiltinThemeId(normalized)) {
          await get().setLightThemeId(normalized);
          return;
        }
        if (isDarkBuiltinThemeId(normalized)) {
          await get().setDarkThemeId(normalized);
          return;
        }
        // Selecting a custom CSS theme exits follow-system mode cleanly.
        set({ themeId: normalized, followSystemTheme: false });
        await applyActiveTheme(normalized);
        await persistAndBroadcast(snapshotSynced(get()), get().locale);
        return;
      }

      const patch: Partial<SyncedSettingsPayload> = { themeId: normalized };
      if (isLightBuiltinThemeId(normalized)) {
        patch.lightThemeId = normalized;
      } else if (isDarkBuiltinThemeId(normalized)) {
        patch.darkThemeId = normalized;
      }
      set(patch);
      await applyActiveTheme(normalized);
      await persistAndBroadcast(snapshotSynced(get()), get().locale);
    },

    setFollowSystemTheme: async (followSystemTheme) => {
      const state = get();
      const systemPrefersDark = detectSystemPrefersDark();
      const effectiveThemeId = resolveEffectiveThemeId({
        themeId: state.themeId,
        followSystemTheme,
        lightThemeId: state.lightThemeId,
        darkThemeId: state.darkThemeId,
        systemPrefersDark,
      });
      set({ followSystemTheme, systemPrefersDark, themeId: effectiveThemeId });
      await applyActiveTheme(effectiveThemeId);
      await persistAndBroadcast(snapshotSynced(get()), get().locale);
    },

    setLightThemeId: async (rawThemeId) => {
      const lightThemeId = normalizeThemeId(rawThemeId);
      const state = get();
      const nextThemeId =
        state.followSystemTheme && !state.systemPrefersDark ? lightThemeId : state.themeId;
      set({ lightThemeId, themeId: nextThemeId });
      if (state.followSystemTheme && !state.systemPrefersDark) {
        await applyActiveTheme(lightThemeId);
      }
      await persistAndBroadcast(snapshotSynced(get()), get().locale);
    },

    setDarkThemeId: async (rawThemeId) => {
      const darkThemeId = normalizeThemeId(rawThemeId);
      const state = get();
      const nextThemeId =
        state.followSystemTheme && state.systemPrefersDark ? darkThemeId : state.themeId;
      set({ darkThemeId, themeId: nextThemeId });
      if (state.followSystemTheme && state.systemPrefersDark) {
        await applyActiveTheme(darkThemeId);
      }
      await persistAndBroadcast(snapshotSynced(get()), get().locale);
    },

    syncSystemColorScheme: async (prefersDark) => {
      const state = get();
      if (!state.followSystemTheme) {
        if (state.systemPrefersDark !== prefersDark) {
          set({ systemPrefersDark: prefersDark });
        }
        return;
      }
      const effectiveThemeId = resolveEffectiveThemeId({
        themeId: state.themeId,
        followSystemTheme: true,
        lightThemeId: state.lightThemeId,
        darkThemeId: state.darkThemeId,
        systemPrefersDark: prefersDark,
      });
      set({ systemPrefersDark: prefersDark, themeId: effectiveThemeId });
      await applyActiveTheme(effectiveThemeId);
    },

    setImageSaveStrategy: (imageSaveStrategy) => updateSynced({ imageSaveStrategy }),

    setEditorFontSize: async (size) => {
      const editorFontSize = clampSettingNumber(size, 13, 22);
      const s = get();
      applyTypographyVars(
        editorFontSize,
        s.editorMaxWidth,
        s.editorLineHeight,
        s.editorFontFamily,
        s.editorMonoFamily,
      );
      await updateSynced({ editorFontSize });
    },

    setEditorMaxWidth: async (width) => {
      const editorMaxWidth = clampSettingNumber(width, 600, 1100);
      const s = get();
      applyTypographyVars(
        s.editorFontSize,
        editorMaxWidth,
        s.editorLineHeight,
        s.editorFontFamily,
        s.editorMonoFamily,
      );
      await updateSynced({ editorMaxWidth });
    },

    setEditorLineHeight: async (lineHeight) => {
      const clamped = Math.min(2.1, Math.max(1.4, Math.round(lineHeight * 100) / 100));
      const s = get();
      applyTypographyVars(
        s.editorFontSize,
        s.editorMaxWidth,
        clamped,
        s.editorFontFamily,
        s.editorMonoFamily,
      );
      await updateSynced({ editorLineHeight: clamped });
    },

    setEditorFontFamily: async (raw) => {
      const editorFontFamily = sanitizeFontFamilySetting(raw) || "theme";
      const s = get();
      applyTypographyVars(
        s.editorFontSize,
        s.editorMaxWidth,
        s.editorLineHeight,
        editorFontFamily,
        s.editorMonoFamily,
      );
      await updateSynced({ editorFontFamily });
    },

    setEditorMonoFamily: async (raw) => {
      const editorMonoFamily = sanitizeFontFamilySetting(raw) || "default";
      const s = get();
      applyTypographyVars(
        s.editorFontSize,
        s.editorMaxWidth,
        s.editorLineHeight,
        s.editorFontFamily,
        editorMonoFamily,
      );
      await updateSynced({ editorMonoFamily });
    },

    setCjkAutoSpace: async (cjkAutoSpace) => {
      applyTypographyFlags(cjkAutoSpace, get().firstLineIndent);
      await updateSynced({ cjkAutoSpace });
    },

    setFirstLineIndent: async (firstLineIndent) => {
      applyTypographyFlags(get().cjkAutoSpace, firstLineIndent);
      await updateSynced({ firstLineIndent });
    },

    applyTypographyDensityPreset: async (preset) => {
      const editorFontSize = clampSettingNumber(preset.editorFontSize, 13, 22);
      const editorMaxWidth = clampSettingNumber(preset.editorMaxWidth, 600, 1100);
      const editorLineHeight = Math.min(
        2.1,
        Math.max(1.4, Math.round(preset.editorLineHeight * 100) / 100),
      );
      const s = get();
      applyTypographyVars(
        editorFontSize,
        editorMaxWidth,
        editorLineHeight,
        s.editorFontFamily,
        s.editorMonoFamily,
      );
      await updateSynced({ editorFontSize, editorLineHeight, editorMaxWidth });
    },

    setCompactTitlebar: (compactTitlebar) => updateSynced({ compactTitlebar }),

    setInlineSyntaxReveal: async (inlineSyntaxReveal) => {
      await updateSynced({ inlineSyntaxReveal });
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("taut:inline-reveal-refresh"));
      }
    },
    setSelectionToolbar: (selectionToolbar) => updateSynced({ selectionToolbar }),

    setPandocPath: (pandocPath) => updateSynced({ pandocPath }),
    setAutoCheckUpdates: (autoCheckUpdates) => updateSynced({ autoCheckUpdates }),

    setSkippedUpdateVersion: (version) => {
      const normalized = version && version.trim().length > 0 ? version.trim() : null;
      return updateSynced({ skippedUpdateVersion: normalized });
    },

    setRestoreLastSession: (restoreLastSession) => updateSynced({ restoreLastSession }),
    setOpenFilesInNewTab: (openFilesInNewTab) => updateSynced({ openFilesInNewTab }),
    setPngForceLightPaper: (pngForceLightPaper) => updateSynced({ pngForceLightPaper }),
    updatePdfPreset: (patch) => {
      const syncedPatch: Partial<SyncedSettingsPayload> = {};
      if (patch.paperSize !== undefined) syncedPatch.pdfPaperSize = patch.paperSize;
      if (patch.orientation !== undefined) syncedPatch.pdfOrientation = patch.orientation;
      if (patch.marginPreset !== undefined) syncedPatch.pdfMarginPreset = patch.marginPreset;
      if (patch.printBackground !== undefined)
        syncedPatch.pdfPrintBackground = patch.printBackground;
      if (patch.showHeaderFooter !== undefined)
        syncedPatch.pdfShowHeaderFooter = patch.showHeaderFooter;
      if (patch.headerTemplate !== undefined) syncedPatch.pdfHeaderTemplate = patch.headerTemplate;
      if (patch.footerTemplate !== undefined) syncedPatch.pdfFooterTemplate = patch.footerTemplate;
      if (patch.pageBreakBeforeH1 !== undefined)
        syncedPatch.pdfPageBreakBeforeH1 = patch.pageBreakBeforeH1;
      if (patch.includeBookmarks !== undefined)
        syncedPatch.pdfIncludeBookmarks = patch.includeBookmarks;
      if (patch.forceLightPaper !== undefined)
        syncedPatch.pdfForceLightPaper = patch.forceLightPaper;
      return updateSynced(syncedPatch);
    },
    updateImageHostSettings: (patch) => updateSynced(patch),
    setShortcutOverride: (id, binding, options) => {
      if (!isShortcutCustomizable(id)) {
        return Promise.resolve();
      }
      const next: ShortcutOverrides = { ...get().shortcutOverrides };
      const isMac = options?.isMac ?? false;
      const defaultNorm = normalizeShortcutTemplate(getDefaultShortcutTemplate(id, isMac));

      if (binding === null) {
        delete next[id];
      } else if (binding === UNBOUND_SHORTCUT) {
        next[id] = UNBOUND_SHORTCUT;
      } else {
        const normalized = normalizeShortcutTemplate(binding);
        if (!normalized) {
          return Promise.resolve();
        }
        if (normalized === defaultNorm) {
          delete next[id];
        } else {
          next[id] = normalized;
        }
      }

      const conflictId = options?.replaceConflictId;
      if (conflictId && conflictId !== id && isShortcutCustomizable(conflictId)) {
        next[conflictId] = UNBOUND_SHORTCUT;
      }

      void syncNativeMenuShortcuts(next).catch(() => undefined);
      return updateSynced({ shortcutOverrides: next });
    },
    resetShortcutOverride: (id) => {
      const current = get().shortcutOverrides;
      if (!(id in current)) {
        return Promise.resolve();
      }
      const next: ShortcutOverrides = { ...current };
      delete next[id];
      void syncNativeMenuShortcuts(next).catch(() => undefined);
      return updateSynced({ shortcutOverrides: next });
    },
    resetAllShortcuts: () => {
      void syncNativeMenuShortcuts({}).catch(() => undefined);
      return updateSynced({ shortcutOverrides: {} });
    },

    applyExternalSettings: (payload) => {
      const merged = mergeSettingsPatch(snapshotSynced(get()), payload);
      const locale = resolveLocale(merged.localeSetting);
      applyDocumentLang(locale);
      applyTypographyVars(
        merged.editorFontSize,
        merged.editorMaxWidth,
        merged.editorLineHeight,
        merged.editorFontFamily,
        merged.editorMonoFamily,
      );
      applyTypographyFlags(merged.cjkAutoSpace, merged.firstLineIndent);
      const systemPrefersDark = get().systemPrefersDark;
      const effectiveThemeId = resolveEffectiveThemeId({
        themeId: merged.themeId,
        followSystemTheme: merged.followSystemTheme,
        lightThemeId: merged.lightThemeId,
        darkThemeId: merged.darkThemeId,
        systemPrefersDark,
      });
      const finalMerged = { ...merged, themeId: effectiveThemeId };
      void applyActiveTheme(effectiveThemeId);
      writeLocalSettings(finalMerged);
      set({ ...finalMerged, locale });
    },

    openSettings: (tab) =>
      set((state) => ({
        settingsOpen: true,
        settingsTab: tab ?? state.settingsTab,
      })),
    setSettingsTab: (settingsTab) => set({ settingsTab }),
    closeSettings: () => set({ settingsOpen: false }),
    toggleSettings: () => set((state) => ({ settingsOpen: !state.settingsOpen })),
    openAbout: () => set({ aboutOpen: true }),
    closeAbout: () => set({ aboutOpen: false }),
    openQuickOpen: () => set({ quickOpenOpen: true }),
    closeQuickOpen: () => set({ quickOpenOpen: false }),
    toggleQuickOpen: () => set((state) => ({ quickOpenOpen: !state.quickOpenOpen })),
    openPdfExport: () => set({ pdfExportOpen: true }),
    closePdfExport: () => set({ pdfExportOpen: false }),
  };
});

export async function subscribeSettingsChanges(
  handler: (payload: Partial<SyncedSettingsPayload>) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    const onStorage = (event: StorageEvent) => {
      const patch = parseLocalStorageEventPatch(event.key, event.newValue);
      if (patch) {
        handler(patch);
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }

  return listen<Partial<SyncedSettingsPayload>>(SETTINGS_SYNC_EVENT, (event) => {
    if (event.payload && typeof event.payload === "object") {
      handler(event.payload);
    }
  });
}
