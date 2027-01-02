import { editorViewCtx, serializerCtx, type Editor } from "@milkdown/kit/core";
import { listenerCtx } from "@milkdown/kit/plugin/listener";
import { TextSelection } from "@milkdown/kit/prose/state";
import {
  forwardRef,
  lazy,
  Suspense,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { useRegisterLocalModal } from "@/hooks/useAnyModalOpen";
import { useI18n } from "@/i18n/useI18n";
import {
  isRootRelativeAssetSrc,
  resolveAssetUrl,
  resolveSrcset,
  type Platform,
} from "@/services/asset-url";
import { useEditorStore } from "@/stores/editorStore";
import { registerActiveWysiwygFlusher } from "@/stores/wysiwyg-sync";
import { reorderProseMirrorSection, type SectionDropPlacement } from "@/utils/section-reorder";
import type { EditorCommandId, EditorCommandPayload, EditorCommandResult } from "./editor-commands";
import { useFloatingToolbars } from "./hooks/useFloatingToolbars";
import { useTypewriterScroll } from "./hooks/useTypewriterScroll";
import type { ImagePopoverTarget } from "./ImagePopover";
import { createMilkdownEditor } from "./milkdown/createMilkdownEditor";
import { executeWysiwygCommand, getWysiwygSelectedText } from "./milkdown/executeWysiwygCommand";
import {
  replaceActiveWysiwygMatch,
  replaceAllWysiwygMatches,
  setWysiwygSearchHighlight,
  type SearchHighlightQuery,
  type SearchMatchSummary,
} from "./milkdown/searchHighlightPlugin";
import { getMarkdownHeadingElements } from "./milkdown/tocPlugin";

const LazyTableToolbar = lazy(() =>
  import("./TableToolbar").then((m) => ({ default: m.TableToolbar })),
);
const LazyLinkPopover = lazy(() =>
  import("./LinkPopover").then((m) => ({ default: m.LinkPopover })),
);
const LazyImagePopover = lazy(() =>
  import("./ImagePopover").then((m) => ({ default: m.ImagePopover })),
);
const LazyImageLightboxModal = lazy(() =>
  import("./ImageLightboxModal").then((m) => ({ default: m.ImageLightboxModal })),
);
const LazySlashCommandMenu = lazy(() =>
  import("./SlashCommandMenu").then((m) => ({ default: m.SlashCommandMenu })),
);
const LazyEmojiPickerMenu = lazy(() =>
  import("./EmojiPickerMenu").then((m) => ({ default: m.EmojiPickerMenu })),
);
const LazySelectionToolbar = lazy(() =>
  import("./SelectionToolbar").then((m) => ({ default: m.SelectionToolbar })),
);

export interface WysiwygEditorHandle {
  focus: () => void;
  deleteRange: (from: number, to: number) => void;
  focusDomTarget: (target: Element) => void;
  scrollToHeadingIndex: (index: number) => void;
  reorderSection: (
    sourceIdx: number,
    targetIdx: number,
    placement: SectionDropPlacement,
  ) => boolean;
  getHeadingElements: () => HTMLElement[];
  executeCommand: (
    commandId: EditorCommandId,
    payload?: EditorCommandPayload,
  ) => Promise<EditorCommandResult>;
  getSelectedText: () => string;
  setSearchHighlight: (
    spec: SearchHighlightQuery | null,
    options?: { scrollToActive?: boolean },
  ) => SearchMatchSummary | null;
  replaceActiveMatch: (replacement: string) => SearchMatchSummary | null;
  replaceAllMatches: (replacement: string) => SearchMatchSummary | null;
}

export interface WysiwygEditorProps {
  tabId?: string;
  initialContent: string;
  assetToken: string | null;
  rootAssetToken?: string | null;
  platform: Platform;
  focusMode?: boolean;
  typewriterMode?: boolean;
  spellcheck?: boolean;
  scrollContainerRef?: React.RefObject<HTMLElement | null>;
  canUploadImageToHost?: boolean;
  uploadingImageToHost?: boolean;
  onUploadImageToHost?: (rawSrc: string) => Promise<string | null>;
  onSaveImage?: (bytes: number[], ext: string, alt: string) => Promise<string | null>;
  onExecuteCommand?: (
    commandId: EditorCommandId,
    options?: { pendingDeleteRange?: { from: number; to: number } },
  ) => void;
  onChange?: (markdown: string, tabId: string) => void;
  onReady?: () => void;
}

export const WysiwygEditor = forwardRef<WysiwygEditorHandle, WysiwygEditorProps>(
  function WysiwygEditor(
    {
      tabId,
      initialContent,
      assetToken,
      rootAssetToken = null,
      platform,
      focusMode = false,
      typewriterMode = false,
      spellcheck = false,
      scrollContainerRef,
      canUploadImageToHost = false,
      uploadingImageToHost = false,
      onUploadImageToHost,
      onSaveImage,
      onExecuteCommand,
      onChange,
      onReady,
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const editorInstanceRef = useRef<Editor | null>(null);
    const boundTabIdRef = useRef(tabId ?? useEditorStore.getState().activeTabId);
    const assetTokenRef = useRef(assetToken);
    const rootAssetTokenRef = useRef(rootAssetToken);
    const platformRef = useRef(platform);
    const onSaveImageRef = useRef(onSaveImage);
    const onChangeRef = useRef(onChange);
    const onReadyRef = useRef(onReady);
    const spellcheckRef = useRef(spellcheck);
    const initialContentRef = useRef(initialContent);
    const docFilePath = useEditorStore((s) => s.filePath);
    const { t } = useI18n();
    const [isComposing, setIsComposing] = useState(false);

    useEffect(() => {
      assetTokenRef.current = assetToken;
      rootAssetTokenRef.current = rootAssetToken;
      platformRef.current = platform;
      onSaveImageRef.current = onSaveImage;
      onChangeRef.current = onChange;
      onReadyRef.current = onReady;
      spellcheckRef.current = spellcheck;
    }, [assetToken, rootAssetToken, platform, onSaveImage, onChange, onReady, spellcheck]);

    const floating = useFloatingToolbars({
      containerRef,
      editorInstanceRef,
      assetTokenRef,
      rootAssetTokenRef,
      scrollContainerRef,
      onExecuteCommand,
    });

    useRegisterLocalModal(floating.lightboxImage !== null);

    useTypewriterScroll(typewriterMode, containerRef, scrollContainerRef);

    useImperativeHandle(ref, () => ({
      focus() {
        const editor = editorInstanceRef.current;
        if (!editor) return;
        try {
          editor.ctx.get(editorViewCtx).focus();
        } catch {
          // Editor not yet ready or already destroyed
        }
      },
      deleteRange(from: number, to: number) {
        const editor = editorInstanceRef.current;
        if (!editor) return;
        try {
          const view = editor.ctx.get(editorViewCtx);
          const safeFrom = Math.max(0, Math.min(from, view.state.doc.content.size));
          const safeTo = Math.max(safeFrom, Math.min(to, view.state.doc.content.size));
          if (safeTo > safeFrom) {
            view.dispatch(view.state.tr.delete(safeFrom, safeTo).scrollIntoView());
          }
          view.focus();
        } catch {
          // Editor not yet ready or already destroyed
        }
      },
      focusDomTarget(target: Element) {
        const editor = editorInstanceRef.current;
        if (!editor) return;
        try {
          const view = editor.ctx.get(editorViewCtx);
          const pos = view.posAtDOM(target, 0);
          const $pos = view.state.doc.resolve(pos);
          view.dispatch(view.state.tr.setSelection(TextSelection.near($pos)));
          view.focus();
        } catch {
          // Ignore targets outside ProseMirror document
        }
      },
      scrollToHeadingIndex(index: number) {
        const container = containerRef.current;
        if (!container) return;
        const headings = getMarkdownHeadingElements(container);
        const target = headings[index];
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      },
      reorderSection(sourceIdx, targetIdx, placement) {
        const editor = editorInstanceRef.current;
        if (!editor) return false;
        try {
          const view = editor.ctx.get(editorViewCtx);
          const tr = reorderProseMirrorSection(view.state, sourceIdx, targetIdx, placement);
          if (!tr) return false;
          view.dispatch(tr);
          view.focus();
          return true;
        } catch {
          return false;
        }
      },
      getHeadingElements() {
        const container = containerRef.current;
        if (!container) return [];
        return getMarkdownHeadingElements(container);
      },
      async executeCommand(commandId: EditorCommandId, payload?: EditorCommandPayload) {
        const editor = editorInstanceRef.current;
        if (!editor) return { handled: false };
        return executeWysiwygCommand(editor, commandId, payload);
      },
      getSelectedText() {
        const editor = editorInstanceRef.current;
        if (!editor) return "";
        return getWysiwygSelectedText(editor);
      },
      setSearchHighlight(spec, options) {
        const editor = editorInstanceRef.current;
        if (!editor) return null;
        const view = editor.ctx.get(editorViewCtx);
        return setWysiwygSearchHighlight(view, spec, options);
      },
      replaceActiveMatch(replacement) {
        const editor = editorInstanceRef.current;
        if (!editor) return null;
        const view = editor.ctx.get(editorViewCtx);
        return replaceActiveWysiwygMatch(view, replacement);
      },
      replaceAllMatches(replacement) {
        const editor = editorInstanceRef.current;
        if (!editor) return null;
        const view = editor.ctx.get(editorViewCtx);
        return replaceAllWysiwygMatches(view, replacement).summary;
      },
    }));

    // Re-render DOM img/source elements cleanly if assetToken/rootAssetToken/platform arrives asynchronously
    // after editor mount (without touching ProseMirror document state or dirty flag).
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;

      const images = container.querySelectorAll<HTMLImageElement>("img[data-raw-src]");
      images.forEach((img) => {
        const raw = img.dataset.rawSrc ?? "";
        const nextSrc = resolveAssetUrl(raw, assetToken, platform, rootAssetToken);
        if (img.getAttribute("src") !== nextSrc) {
          img.setAttribute("src", nextSrc);
        }
      });

      const sources = container.querySelectorAll<HTMLSourceElement>("source[data-raw-srcset]");
      sources.forEach((source) => {
        const rawSrcset = source.dataset.rawSrcset ?? "";
        const nextSrcset = resolveSrcset(rawSrcset, assetToken, platform, rootAssetToken);
        if (source.getAttribute("srcset") !== nextSrcset) {
          source.setAttribute("srcset", nextSrcset);
        }
      });
    }, [assetToken, rootAssetToken, platform]);

    // Apply native spellcheck preference to prose while excluding code, math, and Frontmatter.
    useEffect(() => {
      const root = containerRef.current;
      if (!root) return;
      const syncSpellcheck = () => {
        const pm = root.querySelector<HTMLElement>(".ProseMirror");
        if (pm) {
          pm.setAttribute("spellcheck", spellcheck ? "true" : "false");
        }
        root
          .querySelectorAll<HTMLElement>(
            "pre, code, .taut-code-block, .taut-math-block, .taut-math-inline, .taut-frontmatter",
          )
          .forEach((el) => el.setAttribute("spellcheck", "false"));
      };
      syncSpellcheck();
      const raf = requestAnimationFrame(syncSpellcheck);
      return () => cancelAnimationFrame(raf);
    }, [spellcheck]);

    useEffect(() => {
      const root = containerRef.current;
      if (!root) return;
      const boundTabId = boundTabIdRef.current;

      let cancelled = false;
      let hydrated = false;
      let instance: Editor | null = null;
      let unregisterFlusher: (() => void) | null = null;

      // Clear container in case React 19 StrictMode mounts twice back-to-back.
      root.innerHTML = "";

      void createMilkdownEditor({
        root,
        defaultValue: initialContentRef.current,
        getAssetToken: () => assetTokenRef.current,
        getRootAssetToken: () => rootAssetTokenRef.current,
        getPlatform: () => platformRef.current,
        onSaveImage: (bytes, ext, alt) =>
          onSaveImageRef.current ? onSaveImageRef.current(bytes, ext, alt) : Promise.resolve(null),
        onChange: (md) => {
          if (!hydrated || cancelled) {
            return;
          }
          onChangeRef.current?.(md, boundTabId);
        },
      }).then((editor) => {
        if (cancelled) {
          void editor.destroy();
          return;
        }
        instance = editor;
        editorInstanceRef.current = editor;
        const mountedPm = root.querySelector<HTMLElement>(".ProseMirror");
        if (mountedPm) {
          mountedPm.setAttribute("spellcheck", spellcheckRef.current ? "true" : "false");
        }
        const serializeDirectly = () => {
          if (cancelled || !hydrated || !instance) return;
          const view = instance.ctx.get(editorViewCtx);
          const serializer = instance.ctx.get(serializerCtx);
          const markdown = serializer(view.state.doc);
          onChangeRef.current?.(markdown, boundTabId);
        };
        unregisterFlusher = registerActiveWysiwygFlusher(
          boundTabId,
          () => {
            if (!cancelled && hydrated && instance) {
              instance.ctx.get(listenerCtx).flush();
            }
          },
          serializeDirectly,
        );
        // Enable dirty change tracking only after initial ProseMirror hydration settles.
        queueMicrotask(() => {
          if (!cancelled) {
            hydrated = true;
            onReadyRef.current?.();
          }
        });
      });

      return () => {
        if (hydrated && instance) {
          try {
            instance.ctx.get(listenerCtx).flush();
          } catch {
            try {
              const view = instance.ctx.get(editorViewCtx);
              const serializer = instance.ctx.get(serializerCtx);
              onChangeRef.current?.(serializer(view.state.doc), boundTabId);
            } catch {
              // Ignore teardown errors when ProseMirror view is already destroyed.
            }
          }
        }
        unregisterFlusher?.();
        unregisterFlusher = null;
        cancelled = true;
        hydrated = false;
        const toDestroy = instance;
        instance = null;
        editorInstanceRef.current = null;
        if (toDestroy) {
          void toDestroy.destroy();
        }
        root.innerHTML = "";
      };
    }, []);

    const handleUploadTargetToHost = async (target: ImagePopoverTarget) => {
      if (!onUploadImageToHost) return;
      const uploadedUrl = await onUploadImageToHost(target.src);
      if (!uploadedUrl) return;
      floating.handleUpdateImage(target, { src: uploadedUrl, alt: target.alt });
    };

    return (
      <>
        <div
          ref={containerRef}
          spellCheck={spellcheck}
          data-composing={isComposing ? "true" : undefined}
          onCompositionStart={() => setIsComposing(true)}
          onCompositionEnd={() => setIsComposing(false)}
          className={`taut-editor mx-auto w-full px-8 py-10 ${focusMode ? "taut-focus-mode" : ""} ${
            typewriterMode ? "pb-[45vh] pt-[30vh]" : ""
          }`}
          style={
            {
              maxWidth: "var(--taut-editor-max-width)",
              "--taut-empty-placeholder": JSON.stringify(t("editor.emptyPlaceholder")),
            } as React.CSSProperties
          }
        />
        <Suspense fallback={null}>
          {floating.tableToolbarPos && (
            <LazyTableToolbar
              position={floating.tableToolbarPos}
              expanded={floating.tableToolbarExpanded}
              onToggleExpanded={floating.toggleTableToolbarExpanded}
              onExecute={floating.handleTableAction}
            />
          )}
          {floating.linkPopoverState && (
            <LazyLinkPopover
              state={floating.linkPopoverState}
              onOpenHref={floating.handleOpenLinkHref}
              onSave={floating.handleSaveLink}
              onUnlink={floating.handleUnlink}
              onClose={floating.closeLinkPopover}
            />
          )}
          {floating.imagePopoverTarget && (
            <LazyImagePopover
              target={floating.imagePopoverTarget}
              canRevealLocal={
                isRootRelativeAssetSrc(floating.imagePopoverTarget.src)
                  ? Boolean(rootAssetToken)
                  : Boolean(assetToken)
              }
              canTrashLocal={Boolean(docFilePath)}
              canUploadToHost={canUploadImageToHost}
              uploadingToHost={uploadingImageToHost}
              onUpdate={floating.handleUpdateImage}
              onOpenLightbox={floating.openImageLightboxFromTarget}
              onUploadToHost={
                onUploadImageToHost ? (t) => void handleUploadTargetToHost(t) : undefined
              }
              onRevealLocal={floating.handleRevealImage}
              onDeleteNode={floating.handleDeleteImageNode}
              onDeleteAndTrash={floating.handleDeleteAndTrashImage}
              onClose={floating.closeImagePopover}
            />
          )}
          {floating.lightboxImage && (
            <LazyImageLightboxModal
              image={floating.lightboxImage}
              onClose={floating.closeImageLightbox}
            />
          )}
          {floating.slashMenuState && (
            <LazySlashCommandMenu
              state={floating.slashMenuState}
              onSelect={floating.handleSelectSlashCommand}
              onClose={floating.closeSlashMenu}
            />
          )}
          {floating.emojiMenuState && (
            <LazyEmojiPickerMenu
              state={floating.emojiMenuState}
              onSelect={floating.handleSelectEmoji}
              onClose={floating.closeEmojiMenu}
            />
          )}
          {floating.selectionToolbarState && !floating.linkPopoverState && (
            <LazySelectionToolbar
              state={floating.selectionToolbarState}
              onExecute={floating.handleSelectionAction}
            />
          )}
        </Suspense>
      </>
    );
  },
);
