// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Statusbar } from "@/components/statusbar/Statusbar";
import { UpdateToast } from "@/components/updater/UpdateToast";
import { clearSkippedUpdateVersion } from "@/services/updater-actions";
import { useSettingsStore } from "@/stores/settingsStore";
import { useUpdaterStore } from "@/stores/updaterStore";

describe("UpdateToast and Statusbar update notification flow", () => {
  beforeEach(async () => {
    useUpdaterStore.getState().reset();
    useUpdaterStore.getState().setCurrentVersion("0.1.5");
    await clearSkippedUpdateVersion();
    await useSettingsStore.getState().setLocaleSetting("en");
  });

  afterEach(async () => {
    cleanup();
    useUpdaterStore.getState().reset();
    await clearSkippedUpdateVersion();
    await useSettingsStore.getState().setLocaleSetting("system");
  });

  it("renders non-blocking bottom-right card without stealing focus, then opens modal cleanly", () => {
    const editorInput = document.createElement("textarea");
    document.body.appendChild(editorInput);
    editorInput.focus();
    expect(document.activeElement).toBe(editorInput);

    useUpdaterStore.getState().setAvailable({
      version: "0.1.6",
      notes: "Bug fixes and polish",
      date: "2026-12-30T00:00:00Z",
      clearDismissed: false,
    });

    render(
      <>
        <Statusbar />
        <UpdateToast />
      </>,
    );

    const toast = screen.getByTestId("update-toast");
    expect(toast.textContent).toContain("v0.1.5");
    expect(toast.textContent).toContain("v0.1.6");
    // Must never steal focus from active writing input
    expect(document.activeElement).toBe(editorInput);
    // Statusbar pill is also visible
    expect(screen.getByTestId("status-update-badge")).toBeTruthy();

    // Clicking "View Update" opens UpdateModal and dismisses toast without re-popping on modal close
    fireEvent.click(screen.getByTestId("update-toast-view"));
    expect(useUpdaterStore.getState().modalOpen).toBe(true);
    expect(screen.queryByTestId("update-toast")).toBeNull();

    act(() => {
      useUpdaterStore.getState().closeModal();
    });
    expect(screen.queryByTestId("update-toast")).toBeNull();
    // Statusbar badge remains accessible until Remind Later / Skip
    expect(screen.getByTestId("status-update-badge")).toBeTruthy();

    editorInput.remove();
  });

  it("dismisses toast and statusbar badge for current session on Remind Later or Close", () => {
    useUpdaterStore.getState().setAvailable({
      version: "0.1.6",
      notes: null,
      date: null,
      clearDismissed: false,
    });

    render(
      <>
        <Statusbar />
        <UpdateToast />
      </>,
    );

    expect(screen.getByTestId("update-toast")).toBeTruthy();
    expect(screen.getByTestId("status-update-badge")).toBeTruthy();

    fireEvent.click(screen.getByTestId("update-toast-later"));
    expect(useUpdaterStore.getState().dismissedVersion).toBe("0.1.6");
    expect(screen.queryByTestId("update-toast")).toBeNull();
    expect(screen.queryByTestId("status-update-badge")).toBeNull();
  });

  it("dismisses toast when close icon button is clicked", () => {
    useUpdaterStore.getState().setAvailable({
      version: "0.1.7",
      notes: null,
      date: null,
      clearDismissed: false,
    });

    render(<UpdateToast />);
    expect(screen.getByTestId("update-toast")).toBeTruthy();

    fireEvent.click(screen.getByTestId("update-toast-close"));
    expect(useUpdaterStore.getState().dismissedVersion).toBe("0.1.7");
    expect(screen.queryByTestId("update-toast")).toBeNull();
  });

  it("persists skipped version and hides toast and statusbar badge when Skip is clicked", async () => {
    useUpdaterStore.getState().setAvailable({
      version: "0.1.6",
      notes: null,
      date: null,
      clearDismissed: false,
    });

    render(
      <>
        <Statusbar />
        <UpdateToast />
      </>,
    );

    fireEvent.click(screen.getByTestId("update-toast-skip"));

    await waitFor(() => {
      expect(useSettingsStore.getState().skippedUpdateVersion).toBe("0.1.6");
      expect(useUpdaterStore.getState().status).toBe("idle");
      expect(screen.queryByTestId("update-toast")).toBeNull();
      expect(screen.queryByTestId("status-update-badge")).toBeNull();
    });
  });
});
