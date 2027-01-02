import { useEffect } from "react";
import { useDialogStore } from "@/stores/dialogStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useUpdaterStore } from "@/stores/updaterStore";

/**
 * Returns true whenever any global or locally-mounted modal dialog is open.
 * Used by floating menus (editor context menu, titlebar dropdowns, tab menu,
 * sidebar file-tree menus) so shortcut-triggered modals immediately dismiss
 * open menus instead of leaving them lingering behind the modal backdrop.
 */
export function useAnyModalOpen(): boolean {
  const settingsModalOpen = useSettingsStore(
    (s) => s.settingsOpen || s.aboutOpen || s.quickOpenOpen || s.pdfExportOpen,
  );
  const updateModalOpen = useUpdaterStore((s) => s.modalOpen);
  const dialogModalOpen = useDialogStore((s) => s.activeUnsaved !== null || s.localModalCount > 0);
  return settingsModalOpen || updateModalOpen || dialogModalOpen;
}

/**
 * Registers a component-local modal dialog (e.g. InsertDialog, ImageLightboxModal)
 * with the shared modal counter while `open` is true so floating menus across the
 * app auto-dismiss immediately and never swallow the user's first Escape keypress.
 */
export function useRegisterLocalModal(open: boolean): void {
  useEffect(() => {
    if (!open) return;
    return useDialogStore.getState().registerLocalModal();
  }, [open]);
}
