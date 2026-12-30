// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UnsavedChangesModal } from "@/components/common/UnsavedChangesModal";
import { confirmUnsavedChanges } from "@/services/tauri-api";
import { useDialogStore } from "@/stores/dialogStore";

describe("UnsavedChangesModal & dialogStore confirmation queue", () => {
  beforeEach(() => {
    useDialogStore.getState().reset();
    useDialogStore.getState().setHostMounted(true);
  });

  afterEach(() => {
    cleanup();
    useDialogStore.getState().reset();
    useDialogStore.getState().setHostMounted(false);
  });

  it("renders themed modal with filename, detail, and multi-tab progress badge, resolving save/discard/cancel cleanly", async () => {
    render(<UnsavedChangesModal />);

    let pending!: Promise<string>;
    act(() => {
      pending = confirmUnsavedChanges({
        title: "是否保存对文档的更改？",
        fileName: "retest-report.md",
        message: "是否保存对“retest-report.md”所做的更改？",
        detail: "如果不保存，自上次保存以来的修改将会丢失。",
        saveLabel: "保存",
        discardLabel: "不保存",
        cancelLabel: "取消",
        progress: { current: 1, total: 3 },
      });
    });

    const modal = await screen.findByTestId("unsaved-changes-modal");
    expect(modal.getAttribute("role")).toBe("alertdialog");
    expect(screen.getByTestId("unsaved-dialog-filename").textContent).toContain("retest-report.md");
    expect(screen.getByTestId("unsaved-dialog-progress").textContent).toBe("1 / 3");

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByTestId("unsaved-dialog-save"));
    });

    // Tab cycles cleanly within the 3 dialog buttons without escaping
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByTestId("unsaved-dialog-discard"));
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(screen.getByTestId("unsaved-dialog-cancel"));
    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(screen.getByTestId("unsaved-dialog-discard"));

    fireEvent.click(screen.getByTestId("unsaved-dialog-save"));
    await expect(pending).resolves.toBe("save");
    expect(screen.queryByTestId("unsaved-changes-modal")).toBeNull();
  });

  it("cancels safely on Escape or backdrop click and supports Discard", async () => {
    render(<UnsavedChangesModal />);

    // 1. Escape -> cancel
    let p1!: Promise<string>;
    act(() => {
      p1 = confirmUnsavedChanges({
        title: "Save changes?",
        fileName: "notes.md",
        message: "Save notes.md?",
        detail: "Changes will be lost.",
        saveLabel: "Save",
        discardLabel: "Don't Save",
        cancelLabel: "Cancel",
      });
    });
    await screen.findByTestId("unsaved-changes-modal");
    expect(screen.queryByTestId("unsaved-dialog-progress")).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    await expect(p1).resolves.toBe("cancel");

    // 2. Backdrop click -> cancel
    let p2!: Promise<string>;
    act(() => {
      p2 = confirmUnsavedChanges({
        title: "Save changes?",
        fileName: "notes.md",
        message: "Save notes.md?",
        saveLabel: "Save",
        discardLabel: "Don't Save",
        cancelLabel: "Cancel",
      });
    });
    const backdrop = await screen.findByTestId("unsaved-changes-modal");
    fireEvent.click(backdrop);
    await expect(p2).resolves.toBe("cancel");

    // 3. Discard button -> discard (with soft destructive outline styling)
    let p3!: Promise<string>;
    act(() => {
      p3 = confirmUnsavedChanges({
        title: "Save changes?",
        fileName: "notes.md",
        message: "Save notes.md?",
        saveLabel: "Save",
        discardLabel: "Don't Save",
        cancelLabel: "Cancel",
      });
    });
    await screen.findByTestId("unsaved-changes-modal");
    const discardBtn = screen.getByTestId("unsaved-dialog-discard");
    expect(discardBtn.className).toContain("taut-btn-danger-soft");
    expect(discardBtn.className).toContain("border");
    fireEvent.click(discardBtn);
    await expect(p3).resolves.toBe("discard");

    // 4. macOS Cmd+D shortcut -> discard
    let p4!: Promise<string>;
    act(() => {
      p4 = confirmUnsavedChanges({
        title: "Save changes?",
        fileName: "notes.md",
        message: "Save notes.md?",
        saveLabel: "Save",
        discardLabel: "Don't Save",
        cancelLabel: "Cancel",
      });
    });
    await screen.findByTestId("unsaved-changes-modal");
    fireEvent.keyDown(window, { key: "d", metaKey: true });
    await expect(p4).resolves.toBe("discard");
  });

  it("queues concurrent confirmation requests in FIFO order without dropping promises", async () => {
    render(<UnsavedChangesModal />);

    let firstPromise!: Promise<string>;
    let secondPromise!: Promise<string>;
    act(() => {
      firstPromise = confirmUnsavedChanges({
        title: "First",
        fileName: "first.md",
        message: "First?",
        saveLabel: "Save",
        discardLabel: "Don't Save",
        cancelLabel: "Cancel",
      });
      secondPromise = confirmUnsavedChanges({
        title: "Second",
        fileName: "second.md",
        message: "Second?",
        saveLabel: "Save",
        discardLabel: "Don't Save",
        cancelLabel: "Cancel",
      });
    });

    expect((await screen.findByTestId("unsaved-dialog-filename")).textContent).toContain(
      "first.md",
    );
    fireEvent.click(screen.getByTestId("unsaved-dialog-discard"));
    await expect(firstPromise).resolves.toBe("discard");

    expect((await screen.findByTestId("unsaved-dialog-filename")).textContent).toContain(
      "second.md",
    );
    fireEvent.click(screen.getByTestId("unsaved-dialog-cancel"));
    await expect(secondPromise).resolves.toBe("cancel");
  });
});
