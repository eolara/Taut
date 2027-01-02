import { useDialogStore } from "@/stores/dialogStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useUpdaterStore } from "@/stores/updaterStore";

/**
 * Returns true whenever any global application modal dialog is open.
 * Used by floating menus (editor context menu, titlebar dropdowns, tab menu)
 * so shortcut-triggered modals immediately dismiss open menus instead of
 * leaving them lingering behind the modal backdrop.
 */
export function useAnyModalOpen(): boolean {
  const settingsModalOpen = useSettingsStore(
    (s) => s.settingsOpen || s.aboutOpen || s.quickOpenOpen || s.pdfExportOpen,
  );
  const updateModalOpen = useUpdaterStore((s) => s.modalOpen);
  const unsavedDialogOpen = useDialogStore((s) => s.activeUnsaved !== null);
  return settingsModalOpen || updateModalOpen || unsavedDialogOpen;
}
