import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef } from "react";
import { openDocumentFromPath, restorePreviousSessionIfEnabled } from "@/services/document-actions";
import {
  getPendingOpenFiles,
  getPlatform,
  isTauriRuntime,
  openNewWindow,
} from "@/services/tauri-api";
import { initAppVersion, scheduleStartupSilentUpdateCheck } from "@/services/updater-actions";
import { useEditorStore } from "@/stores/editorStore";
import { useRecentStore } from "@/stores/recentStore";
import { useSettingsStore } from "@/stores/settingsStore";

/**
 * Handles one-time application startup tasks:
 * - loads persisted settings, detects platform & app version
 * - opens CLI / OS-passed files or restores the previous session on the main window
 * - schedules a non-blocking silent update check 3s after launch
 */
export function useAppBootstrap(): void {
  const setPlatform = useEditorStore((s) => s.setPlatform);
  const initSettings = useSettingsStore((s) => s.initSettings);
  const settingsInitialized = useSettingsStore((s) => s.initialized);
  const startupUpdateCheckedRef = useRef(false);

  useEffect(() => {
    let active = true;

    void (async () => {
      await initSettings();
      void initAppVersion();
      const detectedPlatform = await getPlatform();
      if (!active) return;
      setPlatform(detectedPlatform);

      const queryFile = new URLSearchParams(window.location.search).get("file");
      if (queryFile) {
        void useRecentStore.getState().refreshRecent();
        await openDocumentFromPath(queryFile);
        return;
      }

      const pendingFiles = await getPendingOpenFiles().catch(() => []);
      if (!active) return;

      if (pendingFiles.length > 0) {
        void useRecentStore.getState().refreshRecent();
        const [first, ...rest] = pendingFiles;
        await openDocumentFromPath(first);
        for (const extraPath of rest) {
          void openNewWindow(extraPath);
        }
        return;
      }

      if (isTauriRuntime() && getCurrentWindow().label === "main") {
        await restorePreviousSessionIfEnabled();
      } else {
        void useRecentStore.getState().refreshRecent();
      }
    })();

    return () => {
      active = false;
    };
  }, [initSettings, setPlatform]);

  // Delayed silent update check on launch (main window only, never interrupts cold start or typing).
  // Retries once after 30s if the initial cold-launch network request fails transiently.
  useEffect(() => {
    if (!settingsInitialized || startupUpdateCheckedRef.current || !isTauriRuntime()) {
      return;
    }
    if (!useSettingsStore.getState().autoCheckUpdates) {
      return;
    }
    if (getCurrentWindow().label !== "main") {
      return;
    }

    return scheduleStartupSilentUpdateCheck({
      onStarted: () => {
        startupUpdateCheckedRef.current = true;
      },
    });
  }, [settingsInitialized]);

  // Listen for OS Light / Dark mode changes so follow-system theme switches live.
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = (event: MediaQueryListEvent) => {
      void useSettingsStore.getState().syncSystemColorScheme(event.matches);
    };
    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, []);
}
