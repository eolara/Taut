import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearSkippedUpdateVersion,
  scheduleStartupSilentUpdateCheck,
  shouldNotifyUpdate,
  skipCurrentAvailableUpdate,
} from "@/services/updater-actions";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  computeDownloadPercent,
  formatBytes,
  shouldShowUpdateToast,
  useUpdaterStore,
} from "@/stores/updaterStore";

describe("updater helpers & state machine", () => {
  beforeEach(() => {
    useUpdaterStore.getState().reset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("computes clamped download percentages and handles missing totals", () => {
    expect(computeDownloadPercent(0, null)).toBeNull();
    expect(computeDownloadPercent(500, 0)).toBeNull();
    expect(computeDownloadPercent(0, 1000)).toBe(0);
    expect(computeDownloadPercent(456, 1000)).toBe(46);
    expect(computeDownloadPercent(1500, 1000)).toBe(100);
    expect(computeDownloadPercent(-50, 1000)).toBe(0);
  });

  it("formats byte sizes cleanly", () => {
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatBytes(12.5 * 1024 * 1024)).toBe("12.5 MB");
  });

  it("transitions through checking, available, downloading, ready, installing, and error states", () => {
    const store = useUpdaterStore.getState();
    expect(store.status).toBe("idle");

    store.setChecking();
    expect(useUpdaterStore.getState().status).toBe("checking");

    store.setAvailable({
      version: "0.2.0",
      notes: "Signed auto-updater release",
      date: "2026-12-25T00:00:00Z",
    });
    expect(useUpdaterStore.getState().status).toBe("available");
    expect(useUpdaterStore.getState().availableVersion).toBe("0.2.0");
    expect(useUpdaterStore.getState().releaseNotes).toBe("Signed auto-updater release");

    store.setDownloading(512, 1024);
    expect(useUpdaterStore.getState().status).toBe("downloading");
    expect(useUpdaterStore.getState().downloadedBytes).toBe(512);
    expect(useUpdaterStore.getState().totalBytes).toBe(1024);

    store.setDownloadedReady();
    expect(useUpdaterStore.getState().status).toBe("available");
    expect(useUpdaterStore.getState().downloadedReady).toBe(true);

    store.setInstalling();
    expect(useUpdaterStore.getState().status).toBe("installing");

    store.setError("Network timeout");
    expect(useUpdaterStore.getState().status).toBe("error");
    expect(useUpdaterStore.getState().downloadedReady).toBe(false);
    expect(useUpdaterStore.getState().errorMessage).toBe("Network timeout");
  });

  it("preserves dismissed version on silent re-check and clears it on manual re-check", () => {
    const store = useUpdaterStore.getState();
    store.setAvailable({ version: "0.2.0", notes: null, date: null });
    store.dismissVersion("0.2.0");
    expect(useUpdaterStore.getState().dismissedVersion).toBe("0.2.0");

    store.setAvailable({ version: "0.2.0", notes: null, date: null, clearDismissed: false });
    expect(useUpdaterStore.getState().dismissedVersion).toBe("0.2.0");

    store.setAvailable({ version: "0.2.0", notes: null, date: null, clearDismissed: true });
    expect(useUpdaterStore.getState().dismissedVersion).toBeNull();
  });

  it("enables automatic startup update checks by default and syncs settings tab", async () => {
    expect(useSettingsStore.getState().autoCheckUpdates).toBe(true);

    await useSettingsStore.getState().setAutoCheckUpdates(false);
    expect(useSettingsStore.getState().autoCheckUpdates).toBe(false);

    useSettingsStore.getState().openSettings("appearance");
    expect(useSettingsStore.getState().settingsOpen).toBe(true);
    expect(useSettingsStore.getState().settingsTab).toBe("appearance");

    useSettingsStore.getState().openSettings("general");
    expect(useSettingsStore.getState().settingsTab).toBe("general");

    // Restore default for subsequent tests
    await useSettingsStore.getState().setAutoCheckUpdates(true);
    useSettingsStore.getState().closeSettings();
  });

  it("persists skipped update version, suppresses silent check for that version only, and allows manual/newer checks", async () => {
    expect(shouldNotifyUpdate("0.2.0", null, true)).toBe(true);
    expect(shouldNotifyUpdate("0.2.0", "0.2.0", true)).toBe(false);
    expect(shouldNotifyUpdate("0.2.1", "0.2.0", true)).toBe(true);
    expect(shouldNotifyUpdate("0.2.0", "0.2.0", false)).toBe(true);

    useUpdaterStore.getState().setAvailable({
      version: "0.2.0",
      notes: "Optional update",
      date: "2026-12-25T00:00:00Z",
    });

    await skipCurrentAvailableUpdate();
    expect(useSettingsStore.getState().skippedUpdateVersion).toBe("0.2.0");
    expect(useUpdaterStore.getState().status).toBe("idle");
    expect(useUpdaterStore.getState().dismissedVersion).toBe("0.2.0");

    await clearSkippedUpdateVersion();
    expect(useSettingsStore.getState().skippedUpdateVersion).toBeNull();
  });

  it("controls non-blocking UpdateToast visibility without double-notifying after viewing modal", () => {
    const base = {
      status: "available" as const,
      availableVersion: "0.2.0",
      modalOpen: false,
      dismissedVersion: null,
      toastDismissedVersion: null,
      skippedUpdateVersion: null,
    };
    expect(shouldShowUpdateToast(base)).toBe(true);
    expect(shouldShowUpdateToast({ ...base, status: "idle" })).toBe(false);
    expect(shouldShowUpdateToast({ ...base, modalOpen: true })).toBe(false);
    expect(shouldShowUpdateToast({ ...base, dismissedVersion: "0.2.0" })).toBe(false);
    expect(shouldShowUpdateToast({ ...base, toastDismissedVersion: "0.2.0" })).toBe(false);
    expect(shouldShowUpdateToast({ ...base, skippedUpdateVersion: "0.2.0" })).toBe(false);
    // A newer version re-enables the toast even if an older version was dismissed/skipped
    expect(
      shouldShowUpdateToast({
        ...base,
        availableVersion: "0.2.1",
        dismissedVersion: "0.2.0",
        toastDismissedVersion: "0.2.0",
        skippedUpdateVersion: "0.2.0",
      }),
    ).toBe(true);

    const store = useUpdaterStore.getState();
    store.setAvailable({ version: "0.2.0", notes: "Notes", date: null, clearDismissed: false });
    expect(useUpdaterStore.getState().toastDismissedVersion).toBeNull();

    // Opening modal from toast marks toast dismissed while leaving statusbar badge active
    store.openModal();
    expect(useUpdaterStore.getState().modalOpen).toBe(true);
    expect(useUpdaterStore.getState().toastDismissedVersion).toBe("0.2.0");
    expect(useUpdaterStore.getState().dismissedVersion).toBeNull();

    // Closing modal keeps toast dismissed so it does not bounce back immediately
    store.closeModal();
    expect(useUpdaterStore.getState().modalOpen).toBe(false);
    expect(useUpdaterStore.getState().toastDismissedVersion).toBe("0.2.0");

    // Manual re-check while modal is open does not arm a duplicate toast for when modal closes
    store.openModal();
    store.setAvailable({ version: "0.2.0", notes: "Notes", date: null, clearDismissed: true });
    expect(useUpdaterStore.getState().toastDismissedVersion).toBe("0.2.0");
    store.closeModal();

    // Manual re-check finishing after modal was closed DOES allow the toast to surface
    store.setAvailable({ version: "0.2.0", notes: "Notes", date: null, clearDismissed: true });
    expect(useUpdaterStore.getState().toastDismissedVersion).toBeNull();
  });

  it("retries startup silent update check once after transient error and respects cancellation", async () => {
    vi.useFakeTimers();

    // 1. Transient error on first attempt -> retries once after retryDelayMs and stops
    const failingRun = vi
      .fn<() => Promise<"error" | "available">>()
      .mockResolvedValueOnce("error")
      .mockResolvedValueOnce("error");
    const onStarted = vi.fn();

    const cancel1 = scheduleStartupSilentUpdateCheck({
      initialDelayMs: 3_000,
      retryDelayMs: 30_000,
      canCheck: () => true,
      runCheck: failingRun,
      onStarted,
    });

    await vi.advanceTimersByTimeAsync(2_999);
    expect(failingRun).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(onStarted).toHaveBeenCalledTimes(1);
    expect(failingRun).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(29_999);
    expect(failingRun).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(failingRun).toHaveBeenCalledTimes(2);

    // Must not schedule a third retry loop
    await vi.advanceTimersByTimeAsync(120_000);
    expect(failingRun).toHaveBeenCalledTimes(2);
    cancel1();

    // 2. Successful first attempt -> no retry scheduled
    const okRun = vi.fn<() => Promise<"up-to-date">>().mockResolvedValue("up-to-date");
    const cancel2 = scheduleStartupSilentUpdateCheck({
      initialDelayMs: 3_000,
      retryDelayMs: 30_000,
      canCheck: () => true,
      runCheck: okRun,
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(okRun).toHaveBeenCalledTimes(1);
    cancel2();

    // 3. Cancellation clears pending retry cleanly
    const cancelledRun = vi.fn<() => Promise<"error">>().mockResolvedValue("error");
    const cancel3 = scheduleStartupSilentUpdateCheck({
      initialDelayMs: 3_000,
      retryDelayMs: 30_000,
      canCheck: () => true,
      runCheck: cancelledRun,
    });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(cancelledRun).toHaveBeenCalledTimes(1);
    cancel3();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(cancelledRun).toHaveBeenCalledTimes(1);

    // 4. Respects autoCheckUpdates toggled off before retry fires
    let enabled = true;
    const toggleRun = vi.fn<() => Promise<"error">>().mockResolvedValue("error");
    const cancel4 = scheduleStartupSilentUpdateCheck({
      initialDelayMs: 3_000,
      retryDelayMs: 30_000,
      canCheck: () => enabled,
      runCheck: toggleRun,
    });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(toggleRun).toHaveBeenCalledTimes(1);
    enabled = false;
    await vi.advanceTimersByTimeAsync(35_000);
    expect(toggleRun).toHaveBeenCalledTimes(1);
    cancel4();
  });
});
