import { useEffect, type RefObject } from "react";
import type { EditorCommandId } from "@/components/editor/editor-commands";
import type { EditorContainerHandle } from "@/components/editor/EditorContainer";
import {
  findShortcutConflict,
  getDefaultShortcutTemplate,
  getEffectiveShortcutTemplate,
  matchShortcutEvent,
  type ShortcutId,
  type ShortcutOverrides,
} from "@/constants/shortcuts";
import type { TranslationKey } from "@/i18n";
import {
  closeTabWithGuard,
  createNewDocumentWithGuard,
  openDocumentWithGuard,
  openWorkspaceWithDialog,
  reopenLastClosedTab,
  saveCurrentDocument,
  saveDocumentAs,
} from "@/services/document-actions";
import { exportPrintToPdf } from "@/services/export-actions";
import { openNewWindow } from "@/services/tauri-api";
import { useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

type TranslateFn = (key: TranslationKey, params?: Record<string, string | number>) => string;

export function isInputControlFocused(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  const tag = target.tagName.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  return Boolean(target.closest('[role="dialog"], .taut-code-block .cm-content'));
}

const APP_SHORTCUT_IDS: readonly ShortcutId[] = [
  "sourceMode",
  "preferences",
  "searchWorkspace",
  "find",
  "replace",
  "exportPdf",
  "showSidebar",
  "showOutline",
  "showFileList",
  "showFileTree",
  "newWindow",
  "newDocument",
  "openFolder",
  "open",
  "quickOpen",
  "closeTab",
  "reopenClosedTab",
  "nextTab",
  "saveAs",
  "save",
];

const EDITOR_SHORTCUT_COMMANDS: Readonly<Partial<Record<ShortcutId, EditorCommandId>>> = {
  copyAsMarkdown: "edit.copyAsMarkdown",
  moveBlockUp: "edit.moveBlockUp",
  moveBlockDown: "edit.moveBlockDown",
  heading1: "paragraph.heading1",
  heading2: "paragraph.heading2",
  heading3: "paragraph.heading3",
  heading4: "paragraph.heading4",
  heading5: "paragraph.heading5",
  heading6: "paragraph.heading6",
  paragraph: "paragraph.paragraph",
  upgradeHeading: "paragraph.upgradeHeading",
  downgradeHeading: "paragraph.downgradeHeading",
  insertTable: "paragraph.table",
  codeBlock: "paragraph.codeBlock",
  mathBlock: "paragraph.mathBlock",
  blockquote: "paragraph.blockquote",
  orderedList: "paragraph.orderedList",
  bulletList: "paragraph.bulletList",
  taskList: "paragraph.taskList",
  bold: "format.bold",
  italic: "format.italic",
  strikethrough: "format.strikethrough",
  inlineCode: "format.inlineCode",
  link: "format.link",
  image: "format.image",
  clearFormat: "format.clearFormat",
};

const EDITOR_SHORTCUT_ENTRIES = Object.entries(EDITOR_SHORTCUT_COMMANDS) as Array<
  [ShortcutId, EditorCommandId]
>;

/**
 * Returns whether an app-level shortcut should fire while an input/textarea/code block is focused.
 * Shortcuts without a primary Ctrl/Meta modifier (e.g. bare F1-F12 or Alt+key) yield to the text input.
 */
export function canTriggerAppShortcutInInput(event: KeyboardEvent): boolean {
  return event.ctrlKey || event.metaKey;
}

/**
 * Resolves app-level keyboard shortcuts (file, tabs, search, print, view, preferences)
 * against the active user `shortcutOverrides`.
 */
export function matchAppShortcut(
  event: KeyboardEvent,
  overrides?: ShortcutOverrides,
  isMac = false,
): ShortcutId | null {
  for (const id of APP_SHORTCUT_IDS) {
    const template = getEffectiveShortcutTemplate(id, isMac, overrides);
    if (template && matchShortcutEvent(event, template)) {
      return id;
    }
  }
  return null;
}

/**
 * Resolves editor formatting/paragraph keyboard shortcuts (excluding app-level file/view shortcuts),
 * honoring any user `shortcutOverrides`.
 */
export function matchEditorCommandShortcut(
  event: KeyboardEvent,
  overrides?: ShortcutOverrides,
  isMac = false,
): EditorCommandId | null {
  for (const [id, commandId] of EDITOR_SHORTCUT_ENTRIES) {
    const template = getEffectiveShortcutTemplate(id, isMac, overrides);
    if (template && matchShortcutEvent(event, template)) {
      return commandId;
    }
  }
  return null;
}

/**
 * Returns true if the event hits the default binding of an editor shortcut that the user
 * has explicitly overridden or cleared, so Milkdown/CodeMirror built-in keymaps don't fire it.
 */
function isDisplacedDefaultEditorShortcut(
  event: KeyboardEvent,
  overrides: ShortcutOverrides,
  isMac: boolean,
): boolean {
  for (const [id] of EDITOR_SHORTCUT_ENTRIES) {
    if (!(id in overrides)) continue;
    const defaultTemplate = getDefaultShortcutTemplate(id, isMac);
    const effectiveTemplate = getEffectiveShortcutTemplate(id, isMac, overrides);
    if (effectiveTemplate !== defaultTemplate && matchShortcutEvent(event, defaultTemplate)) {
      return true;
    }
  }
  return false;
}

export interface UseGlobalShortcutsParams {
  editorRef: RefObject<EditorContainerHandle | null>;
  translateRef: RefObject<TranslateFn>;
  onOpenWorkspaceSearch: () => void;
}

/**
 * Registers application-wide keyboard shortcuts (file, tabs, search, view, paragraph & format)
 * in the capture phase so user-rebound bindings override ProseMirror/CodeMirror default keymaps.
 */
export function useGlobalShortcuts({
  editorRef,
  translateRef,
  onOpenWorkspaceSearch,
}: UseGlobalShortcutsParams): void {
  const toggleMode = useEditorStore((s) => s.toggleMode);
  const toggleSidebarOpen = useSettingsStore((s) => s.toggleSidebarOpen);
  const toggleSettings = useSettingsStore((s) => s.toggleSettings);
  const toggleQuickOpen = useSettingsStore((s) => s.toggleQuickOpen);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;

      // Block all global document/tab/view shortcuts while a modal dialog is open so
      // pressing Ctrl+N, Ctrl+/, Ctrl+W, Ctrl+Tab, etc. never mutates background tabs
      // or interferes with shortcut recording inside SettingsModal.
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
        return;
      }

      const overrides = useSettingsStore.getState().shortcutOverrides;
      const isMac = useEditorStore.getState().platform === "macos";
      const tr = translateRef.current;
      const inputFocused = isInputControlFocused(event.target);

      const appShortcut =
        !inputFocused || canTriggerAppShortcutInInput(event)
          ? matchAppShortcut(event, overrides, isMac)
          : null;
      if (appShortcut) {
        switch (appShortcut) {
          case "sourceMode":
            event.preventDefault();
            event.stopPropagation();
            toggleMode();
            return;
          case "preferences":
            event.preventDefault();
            event.stopPropagation();
            toggleSettings();
            return;
          case "searchWorkspace":
            event.preventDefault();
            event.stopPropagation();
            onOpenWorkspaceSearch();
            return;
          case "find":
            event.preventDefault();
            event.stopPropagation();
            editorRef.current?.openFind();
            return;
          case "replace":
            event.preventDefault();
            event.stopPropagation();
            editorRef.current?.openReplace();
            return;
          case "exportPdf":
            event.preventDefault();
            event.stopPropagation();
            void exportPrintToPdf();
            return;
          case "showSidebar":
            event.preventDefault();
            event.stopPropagation();
            void toggleSidebarOpen();
            return;
          case "showOutline":
            event.preventDefault();
            event.stopPropagation();
            useWorkspaceStore.getState().setActiveTab("outline");
            void useSettingsStore.getState().setSidebarOpen(true);
            return;
          case "showFileList":
            event.preventDefault();
            event.stopPropagation();
            useWorkspaceStore.getState().setActiveTab("files");
            void useSettingsStore.getState().setFileListViewMode("articles");
            void useSettingsStore.getState().setSidebarOpen(true);
            return;
          case "showFileTree":
            event.preventDefault();
            event.stopPropagation();
            useWorkspaceStore.getState().setActiveTab("files");
            void useSettingsStore.getState().setFileListViewMode("tree");
            void useSettingsStore.getState().setSidebarOpen(true);
            return;
          case "newWindow":
            event.preventDefault();
            event.stopPropagation();
            void openNewWindow();
            return;
          case "newDocument":
            event.preventDefault();
            event.stopPropagation();
            void createNewDocumentWithGuard(tr);
            return;
          case "openFolder":
            event.preventDefault();
            event.stopPropagation();
            void openWorkspaceWithDialog(tr);
            return;
          case "open":
            event.preventDefault();
            event.stopPropagation();
            void openDocumentWithGuard(tr);
            return;
          case "quickOpen":
            event.preventDefault();
            event.stopPropagation();
            toggleQuickOpen();
            return;
          case "closeTab": {
            const state = useEditorStore.getState();
            if (state.tabs.length > 1) {
              event.preventDefault();
              event.stopPropagation();
              void closeTabWithGuard(state.activeTabId, tr);
              return;
            }
            break;
          }
          case "reopenClosedTab":
            event.preventDefault();
            event.stopPropagation();
            void reopenLastClosedTab(tr);
            return;
          case "nextTab": {
            const state = useEditorStore.getState();
            if (state.tabs.length > 1) {
              event.preventDefault();
              event.stopPropagation();
              state.cycleTab(1);
              return;
            }
            break;
          }
          case "saveAs":
            event.preventDefault();
            event.stopPropagation();
            void saveDocumentAs(tr);
            return;
          case "save":
            event.preventDefault();
            event.stopPropagation();
            void saveCurrentDocument(tr);
            return;
          default:
            break;
        }
      }

      // Skip editor formatting/paragraph shortcuts while typing in inputs, dialogs, or embedded code blocks.
      if (!inputFocused) {
        const editorCmd = matchEditorCommandShortcut(event, overrides, isMac);
        if (editorCmd) {
          event.preventDefault();
          event.stopPropagation();
          void editorRef.current?.executeCommand(editorCmd);
          return;
        }
      }

      // Preserve Ctrl+Shift+Tab / Cmd+Shift+Tab reverse tab cycling when nextTab keeps its default
      // and no other shortcut claims {mod}+Shift+Tab.
      if (
        getEffectiveShortcutTemplate("nextTab", isMac, overrides) === "{mod}+Tab" &&
        matchShortcutEvent(event, "{mod}+Shift+Tab") &&
        !findShortcutConflict("nextTab", "{mod}+Shift+Tab", isMac, overrides)
      ) {
        const state = useEditorStore.getState();
        if (state.tabs.length > 1) {
          event.preventDefault();
          event.stopPropagation();
          state.cycleTab(-1);
          return;
        }
      }

      // Prevent ProseMirror / CodeMirror built-in keymaps from firing a displaced default shortcut.
      if (!inputFocused && isDisplacedDefaultEditorShortcut(event, overrides, isMac)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [
    editorRef,
    onOpenWorkspaceSearch,
    toggleMode,
    toggleQuickOpen,
    toggleSettings,
    toggleSidebarOpen,
    translateRef,
  ]);
}
