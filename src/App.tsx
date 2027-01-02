import { lazy, Suspense, useCallback, useEffect, useRef } from "react";
import { EditorErrorBoundary } from "@/components/common/ErrorBoundary";
import { NoticeToast } from "@/components/common/NoticeToast";
import { EditorContainer, type EditorContainerHandle } from "@/components/editor/EditorContainer";
import { Sidebar } from "@/components/sidebar/Sidebar";
import { Statusbar } from "@/components/statusbar/Statusbar";
import { Titlebar } from "@/components/titlebar/Titlebar";
import { useAnyModalOpen } from "@/hooks/useAnyModalOpen";
import { useAppBootstrap } from "@/hooks/useAppBootstrap";
import { useAutoSaveAndCloseGuard } from "@/hooks/useAutoSaveAndCloseGuard";
import { useGlobalShortcuts } from "@/hooks/useGlobalShortcuts";
import { useImmersiveChrome } from "@/hooks/useImmersiveChrome";
import { useTauriNativeEvents } from "@/hooks/useTauriNativeEvents";
import { useI18n } from "@/i18n/useI18n";
import { confirmDiscardIfDirty, openDocumentFromPath } from "@/services/document-actions";
import { useDialogStore } from "@/stores/dialogStore";
import { useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { shouldShowUpdateToast, useUpdaterStore } from "@/stores/updaterStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { normalizePathForCompare } from "@/utils/file-tree";

const LazySettingsModal = lazy(() =>
  import("@/components/settings/SettingsModal").then((m) => ({ default: m.SettingsModal })),
);
const LazyAboutModal = lazy(() =>
  import("@/components/about/AboutModal").then((m) => ({ default: m.AboutModal })),
);
const LazyUpdateModal = lazy(() =>
  import("@/components/updater/UpdateModal").then((m) => ({ default: m.UpdateModal })),
);
const LazyUpdateToast = lazy(() =>
  import("@/components/updater/UpdateToast").then((m) => ({ default: m.UpdateToast })),
);
const LazyQuickOpenModal = lazy(() =>
  import("@/components/quick-open/QuickOpenModal").then((m) => ({ default: m.QuickOpenModal })),
);
const LazyPdfExportModal = lazy(() =>
  import("@/components/export/PdfExportModal").then((m) => ({ default: m.PdfExportModal })),
);
const LazyUnsavedChangesModal = lazy(() =>
  import("@/components/common/UnsavedChangesModal").then((m) => ({
    default: m.UnsavedChangesModal,
  })),
);

export function App() {
  const sidebarOpen = useSettingsStore((s) => s.sidebarOpen);
  const setSidebarOpen = useSettingsStore((s) => s.setSidebarOpen);
  const settingsOpen = useSettingsStore((s) => s.settingsOpen);
  const aboutOpen = useSettingsStore((s) => s.aboutOpen);
  const quickOpenOpen = useSettingsStore((s) => s.quickOpenOpen);
  const pdfExportOpen = useSettingsStore((s) => s.pdfExportOpen);
  const skippedUpdateVersion = useSettingsStore((s) => s.skippedUpdateVersion);
  const focusMode = useEditorStore((s) => s.focusMode);
  const anyModalOpen = useAnyModalOpen();
  const writingImmersed = useImmersiveChrome(focusMode, anyModalOpen);
  const hasUnsavedDialog = useDialogStore((s) => s.activeUnsaved !== null);
  const updateModalOpen = useUpdaterStore((s) => s.modalOpen);
  const updateStatus = useUpdaterStore((s) => s.status);
  const availableVersion = useUpdaterStore((s) => s.availableVersion);
  const dismissedVersion = useUpdaterStore((s) => s.dismissedVersion);
  const toastDismissedVersion = useUpdaterStore((s) => s.toastDismissedVersion);
  const showUpdateToast = shouldShowUpdateToast({
    status: updateStatus,
    availableVersion,
    modalOpen: updateModalOpen,
    dismissedVersion,
    toastDismissedVersion,
    skippedUpdateVersion,
  });

  const { t, locale } = useI18n();
  const translateRef = useRef(t);
  const editorRef = useRef<EditorContainerHandle | null>(null);
  const jumpTimerRef = useRef<number | null>(null);

  useEffect(() => {
    useDialogStore.getState().setHostMounted(true);
    return () => {
      useDialogStore.getState().setHostMounted(false);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (jumpTimerRef.current !== null) {
        window.clearTimeout(jumpTimerRef.current);
        jumpTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    translateRef.current = t;
  }, [t]);

  useEffect(() => {
    useEditorStore.getState().syncWelcomeLocale(locale);
  }, [locale]);

  const openWorkspaceSearch = useCallback(() => {
    useWorkspaceStore.getState().setActiveTab("search");
    void setSidebarOpen(true);
  }, [setSidebarOpen]);

  const handleSelectSearchMatch = useCallback(async (matchPath: string, line: number) => {
    const active = useEditorStore.getState().filePath;
    if (!active || normalizePathForCompare(active) !== normalizePathForCompare(matchPath)) {
      const existingTab = useEditorStore.getState().findTabByPath(matchPath);
      if (existingTab) {
        useEditorStore.getState().switchTab(existingTab.id);
      } else {
        if (!useSettingsStore.getState().openFilesInNewTab) {
          const ok = await confirmDiscardIfDirty(translateRef.current);
          if (!ok) return;
        }
        const loaded = await openDocumentFromPath(matchPath);
        if (!loaded) return;
      }
    }
    if (jumpTimerRef.current !== null) {
      window.clearTimeout(jumpTimerRef.current);
    }
    jumpTimerRef.current = window.setTimeout(() => {
      jumpTimerRef.current = null;
      editorRef.current?.jumpToLine(line);
    }, 80);
  }, []);

  useAppBootstrap();
  useTauriNativeEvents({
    editorRef,
    translateRef,
    onOpenWorkspaceSearch: openWorkspaceSearch,
  });
  useGlobalShortcuts({
    editorRef,
    translateRef,
    onOpenWorkspaceSearch: openWorkspaceSearch,
  });
  useAutoSaveAndCloseGuard(translateRef);

  return (
    <div
      data-writing-immersed={writingImmersed ? "true" : "false"}
      className="taut-print-shell flex h-screen w-screen flex-col overflow-hidden"
    >
      <Titlebar
        onOpenFind={() => editorRef.current?.openFind()}
        onOpenReplace={() => editorRef.current?.openReplace()}
        onOpenWorkspaceSearch={openWorkspaceSearch}
        onExecuteCommand={(cmd) => void editorRef.current?.executeCommand(cmd)}
      />

      <div className="taut-print-shell flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          open={sidebarOpen}
          onSelectHeading={(heading) => editorRef.current?.scrollToHeading(heading)}
          onReorderSection={(src, tgt, placement) =>
            editorRef.current?.reorderSection(src, tgt, placement)
          }
          onSelectSearchMatch={(matchPath, line) => void handleSelectSearchMatch(matchPath, line)}
        />
        <div className="taut-print-shell flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <EditorErrorBoundary>
            <EditorContainer ref={editorRef} />
          </EditorErrorBoundary>
          <Statusbar />
        </div>
      </div>

      <div
        data-testid="toast-stack"
        className="taut-no-print pointer-events-none fixed right-4 bottom-9 z-40 flex flex-col-reverse items-end gap-2.5"
      >
        <NoticeToast />
        <Suspense fallback={null}>{showUpdateToast && <LazyUpdateToast />}</Suspense>
      </div>

      <Suspense fallback={null}>
        {settingsOpen && <LazySettingsModal />}
        {aboutOpen && <LazyAboutModal />}
        {updateModalOpen && <LazyUpdateModal />}
        {quickOpenOpen && <LazyQuickOpenModal />}
        {pdfExportOpen && <LazyPdfExportModal />}
        {hasUnsavedDialog && <LazyUnsavedChangesModal />}
      </Suspense>
    </div>
  );
}

export default App;
