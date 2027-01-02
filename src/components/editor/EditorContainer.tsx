import {
  forwardRef,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { TabBar } from "@/components/tabs/TabBar";
import { useAnyModalOpen, useRegisterLocalModal } from "@/hooks/useAnyModalOpen";
import { useI18n } from "@/i18n/useI18n";
import {
  handlePastedImagePersistence,
  uploadSingleLocalImagePreservingWidth,
} from "@/services/image-upload-actions";
import { registerTyporaRootAssetDir } from "@/services/tauri-api";
import { isLargeDocument, useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { extractHeadingsFromMarkdown, type OutlineHeading } from "@/utils/outline";
import { reorderMarkdownSection, type SectionDropPlacement } from "@/utils/section-reorder";
import {
  findTextMatches,
  replaceMatchedFragment,
  type FindOptions,
  type TextMatch,
} from "@/utils/text-search";
import type { EditorCommandId, EditorCommandPayload } from "./editor-commands";
import { EditorBanners } from "./EditorBanners";
import type { ContextMenuBlockTarget, EditorContextMenuState } from "./EditorContextMenu";
import { FindReplaceBar, type ActiveSearchPayload } from "./FindReplaceBar";
import type { InsertDialogKind } from "./InsertDialog";
import { extractTyporaRootUrl } from "./milkdown/frontmatter";
import type { SearchMatchSummary } from "./milkdown/searchHighlightPlugin";
import type { SourceEditorHandle } from "./SourceEditor";
import { WysiwygEditor, type WysiwygEditorHandle } from "./WysiwygEditor";

const LazySourceEditor = lazy(() => import("./SourceEditor"));
const LazyEditorContextMenu = lazy(() =>
  import("./EditorContextMenu").then((m) => ({ default: m.EditorContextMenu })),
);
const LazyInsertDialog = lazy(() =>
  import("./InsertDialog").then((m) => ({ default: m.InsertDialog })),
);

export interface EditorContainerHandle {
  scrollToHeading: (heading: OutlineHeading) => void;
  reorderSection: (sourceIdx: number, targetIdx: number, placement: SectionDropPlacement) => void;
  jumpToLine: (line: number) => void;
  openFind: () => void;
  openReplace: () => void;
  executeCommand: (commandId: EditorCommandId, payload?: EditorCommandPayload) => Promise<void>;
}

export const EditorContainer = forwardRef<EditorContainerHandle>(
  function EditorContainer(_props, ref) {
    const platform = useEditorStore((s) => s.platform);
    const activeTabId = useEditorStore((s) => s.activeTabId);
    const filePath = useEditorStore((s) => s.filePath);
    const documentVersion = useEditorStore((s) => s.documentVersion);
    const content = useEditorStore((s) => s.content);
    const lineCount = useEditorStore((s) => s.lineCount);
    const assetToken = useEditorStore((s) => s.assetToken);
    const externalConflict = useEditorStore((s) => s.externalConflict);
    const mode = useEditorStore((s) => s.mode);
    const autoSwitchedLargeDoc = useEditorStore((s) => s.autoSwitchedLargeDoc);
    const focusMode = useEditorStore((s) => s.focusMode);
    const typewriterMode = useEditorStore((s) => s.typewriterMode);
    const notice = useEditorStore((s) => s.notice);
    const updateTabContent = useEditorStore((s) => s.updateTabContent);
    const clearExternalConflict = useEditorStore((s) => s.clearExternalConflict);
    const setMode = useEditorStore((s) => s.setMode);
    const showNotice = useEditorStore((s) => s.showNotice);

    const imageHostProvider = useSettingsStore((s) => s.imageHostProvider);
    const spellcheckEnabled = useSettingsStore((s) => s.spellcheckEnabled);

    const headings = useWorkspaceStore((s) => s.headings);
    const setHeadings = useWorkspaceStore((s) => s.setHeadings);
    const setActiveHeadingIndex = useWorkspaceStore((s) => s.setActiveHeadingIndex);

    const { t } = useI18n();
    const anyModalOpen = useAnyModalOpen();

    const wysiwygScrollRef = useRef<HTMLDivElement | null>(null);
    const wysiwygRef = useRef<WysiwygEditorHandle | null>(null);
    const sourceRef = useRef<SourceEditorHandle | null>(null);
    const lastScrollRatioRef = useRef(0);
    const prevModeRef = useRef(mode);
    const imageNoticeTimerRef = useRef<number | null>(null);
    const jumpRafRef = useRef<number | null>(null);

    const [dismissedLargeDocVersion, setDismissedLargeDocVersion] = useState<number | null>(null);
    const [isScrolled, setIsScrolled] = useState(false);
    const [imageNotice, setImageNotice] = useState<string | null>(null);
    const [uploadingImageToHost, setUploadingImageToHost] = useState(false);
    const [findOpen, setFindOpen] = useState(false);
    const [showReplace, setShowReplace] = useState(false);
    const [wysiwygSearchSummary, setWysiwygSearchSummary] = useState<SearchMatchSummary | null>(
      null,
    );
    const activeSearchRef = useRef<ActiveSearchPayload | null>(null);
    const [contextMenu, setContextMenu] = useState<EditorContextMenuState | null>(null);
    const [insertDialog, setInsertDialog] = useState<{
      kind: InsertDialogKind;
      initialText: string;
      pendingDeleteRange?: { from: number; to: number };
    } | null>(null);
    const [rootAssetToken, setRootAssetToken] = useState<string | null>(null);

    const typoraRootUrl = useMemo(() => extractTyporaRootUrl(content), [content]);

    useRegisterLocalModal(insertDialog !== null);

    const handleCloseContextMenu = useCallback(() => {
      setContextMenu(null);
    }, []);

    useEffect(() => {
      if (anyModalOpen || insertDialog !== null || findOpen) {
        setContextMenu(null);
      }
    }, [anyModalOpen, findOpen, insertDialog]);

    useEffect(() => {
      setContextMenu(null);
    }, [activeTabId, documentVersion, mode]);

    useEffect(() => {
      if (!filePath || !typoraRootUrl) {
        setRootAssetToken(null);
        return;
      }
      let cancelled = false;
      void registerTyporaRootAssetDir(filePath, typoraRootUrl)
        .then((token) => {
          if (!cancelled) {
            setRootAssetToken(token);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setRootAssetToken(null);
          }
        });
      return () => {
        cancelled = true;
      };
    }, [filePath, typoraRootUrl]);

    const modKey = platform === "macos" ? "⌘" : "Ctrl";

    const getActiveSelectionText = useCallback(() => {
      if (useEditorStore.getState().mode === "source") {
        return sourceRef.current?.getSelectedText() ?? "";
      }
      return wysiwygRef.current?.getSelectedText() ?? "";
    }, []);

    const dispatchEditorCommand = useCallback(
      async (
        commandId: EditorCommandId,
        payload?: EditorCommandPayload,
        options?: { pendingDeleteRange?: { from: number; to: number } },
      ) => {
        if (commandId === "edit.copyAsRichText") {
          const { copyCurrentDocumentAsRichText } = await import("@/services/export-actions");
          const outcome = await copyCurrentDocumentAsRichText(t);
          if (outcome.message) {
            showNotice({ kind: outcome.ok ? "info" : "error", text: outcome.message });
          }
          return;
        }

        if (!payload) {
          const pendingDeleteRange = options?.pendingDeleteRange;
          if (commandId === "paragraph.table") {
            setInsertDialog({ kind: "table", initialText: "", pendingDeleteRange });
            return;
          }
          if (commandId === "format.link") {
            setInsertDialog({
              kind: "link",
              initialText: getActiveSelectionText(),
              pendingDeleteRange,
            });
            return;
          }
        }

        const activeMode = useEditorStore.getState().mode;
        const result =
          activeMode === "source"
            ? await sourceRef.current?.executeCommand(commandId, payload)
            : await wysiwygRef.current?.executeCommand(commandId, payload);

        if (result?.copiedMarkdown) {
          showNotice({ kind: "info", text: t("editor.copiedAsMarkdown") });
        }
      },
      [getActiveSelectionText, showNotice, t],
    );

    const handleConfirmInsert = useCallback(
      (kind: InsertDialogKind, payload: EditorCommandPayload) => {
        const pendingRange = insertDialog?.pendingDeleteRange;
        setInsertDialog(null);
        if (pendingRange) {
          wysiwygRef.current?.deleteRange(pendingRange.from, pendingRange.to);
        }
        const commandId: EditorCommandId = kind === "table" ? "paragraph.table" : "format.link";
        void dispatchEditorCommand(commandId, payload);
      },
      [dispatchEditorCommand, insertDialog],
    );

    const handleEditorContextMenu = useCallback((event: React.MouseEvent<HTMLElement>) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target && target.closest("input, select")) {
        return;
      }

      const codeBlockEl = target?.closest<HTMLElement>(".taut-code-block") ?? null;
      const mathBlockEl = target?.closest<HTMLElement>(".taut-math-block") ?? null;
      const tocEl = target?.closest<HTMLElement>("nav.taut-toc") ?? null;
      const tableEl = target?.closest<HTMLElement>("table") ?? null;

      // Preserve native menu for textareas outside our math block NodeView.
      if (target && target.closest("textarea") && !mathBlockEl) {
        return;
      }

      let blockTarget: ContextMenuBlockTarget | null = null;
      if (useEditorStore.getState().mode === "wysiwyg") {
        if (codeBlockEl) {
          blockTarget = {
            kind: codeBlockEl.dataset.language === "mermaid" ? "mermaid" : "codeBlock",
            element: codeBlockEl,
          };
        } else if (mathBlockEl) {
          blockTarget = {
            kind: "mathBlock",
            element: mathBlockEl,
          };
        } else if (tocEl) {
          blockTarget = {
            kind: "toc",
            element: tocEl,
          };
        } else if (tableEl) {
          const cellEl = target?.closest<HTMLElement>("td, th") ?? null;
          if (cellEl) {
            const sel = window.getSelection();
            const selInCell =
              sel && sel.rangeCount > 0 && sel.anchorNode ? cellEl.contains(sel.anchorNode) : false;
            if (!selInCell) {
              wysiwygRef.current?.focusDomTarget(cellEl);
            }
          }
          const rawAlign = (
            cellEl?.style.textAlign ||
            cellEl?.getAttribute("align") ||
            "left"
          ).toLowerCase();
          const tableAlign =
            rawAlign === "center" || rawAlign === "right" ? rawAlign : ("left" as const);
          blockTarget = {
            kind: "table",
            element: tableEl,
            tableAlign,
          };
        }
      }

      event.preventDefault();
      setContextMenu({ x: event.clientX, y: event.clientY, blockTarget });
    }, []);

    const handleSavePastedImage = useCallback(
      async (bytes: number[], ext: string): Promise<string | null> => {
        const { activeTabId: sourceTabId, filePath: activePath } = useEditorStore.getState();
        const result = await handlePastedImagePersistence({
          bytes,
          ext,
          sourceTabId,
          docPath: activePath,
          t,
          onStatus: (msg) => setImageNotice(msg),
        });
        if (result.notice) {
          if (result.notice.kind === "info" && !result.src) {
            setImageNotice(result.notice.text);
            if (imageNoticeTimerRef.current !== null) {
              window.clearTimeout(imageNoticeTimerRef.current);
            }
            imageNoticeTimerRef.current = window.setTimeout(() => {
              imageNoticeTimerRef.current = null;
              setImageNotice(null);
            }, 4000);
          } else {
            if (imageNoticeTimerRef.current !== null) {
              window.clearTimeout(imageNoticeTimerRef.current);
              imageNoticeTimerRef.current = null;
            }
            setImageNotice(null);
            showNotice(result.notice);
          }
        } else {
          if (imageNoticeTimerRef.current !== null) {
            window.clearTimeout(imageNoticeTimerRef.current);
            imageNoticeTimerRef.current = null;
          }
          setImageNotice(null);
        }
        return result.src;
      },
      [showNotice, t],
    );

    const handleUploadImageToHost = useCallback(
      async (rawSrc: string): Promise<string | null> => {
        const activePath = useEditorStore.getState().filePath;
        if (!activePath || imageHostProvider === "none") return null;
        setUploadingImageToHost(true);
        try {
          const uploadedUrl = await uploadSingleLocalImagePreservingWidth(activePath, rawSrc);
          showNotice({ kind: "success", text: t("image.uploadSuccess") });
          return uploadedUrl;
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          showNotice({ kind: "error", text: t("image.uploadFailed", { reason }) });
          return null;
        } finally {
          setUploadingImageToHost(false);
        }
      },
      [imageHostProvider, showNotice, t],
    );

    const handleEditorContentChange = useCallback(
      (markdown: string, tabId: string) => {
        updateTabContent(tabId || useEditorStore.getState().activeTabId, markdown);
      },
      [updateTabContent],
    );

    const scrollWysiwygToLineRatio = useCallback((line: number, totalLines: number) => {
      const scroller = wysiwygScrollRef.current;
      if (!scroller) return;
      const ratio = totalLines > 1 ? Math.max(0, Math.min(1, (line - 1) / (totalLines - 1))) : 0;
      const maxScroll = scroller.scrollHeight - scroller.clientHeight;
      if (maxScroll > 0) {
        scroller.scrollTo({ top: ratio * maxScroll, behavior: "smooth" });
      }
    }, []);

    useImperativeHandle(ref, () => ({
      scrollToHeading(heading: OutlineHeading) {
        setActiveHeadingIndex(heading.index);
        if (mode === "wysiwyg") {
          wysiwygRef.current?.scrollToHeadingIndex(heading.index);
        } else {
          sourceRef.current?.scrollToLine(heading.line);
        }
      },
      reorderSection(sourceIdx: number, targetIdx: number, placement: SectionDropPlacement) {
        if (useEditorStore.getState().mode === "wysiwyg") {
          wysiwygRef.current?.reorderSection(sourceIdx, targetIdx, placement);
          return;
        }
        const currentMd = useEditorStore.getState().content;
        const nextMd = reorderMarkdownSection(currentMd, sourceIdx, targetIdx, placement);
        if (nextMd !== null && nextMd !== currentMd) {
          sourceRef.current?.replaceDocumentText(nextMd);
        }
      },
      jumpToLine(line: number) {
        if (useEditorStore.getState().mode === "source") {
          sourceRef.current?.scrollToLine(line);
        } else {
          const total = Math.max(1, useEditorStore.getState().lineCount);
          if (jumpRafRef.current !== null) {
            cancelAnimationFrame(jumpRafRef.current);
          }
          jumpRafRef.current = requestAnimationFrame(() => {
            jumpRafRef.current = null;
            scrollWysiwygToLineRatio(line, total);
          });
        }
      },
      openFind() {
        setFindOpen(true);
        setShowReplace(false);
      },
      openReplace() {
        setFindOpen(true);
        setShowReplace(true);
      },
      executeCommand(commandId: EditorCommandId, payload?: EditorCommandPayload) {
        return dispatchEditorCommand(commandId, payload);
      },
    }));

    // Adaptive throttled Outline extraction (150ms normally, 450ms for >100KB documents)
    useEffect(() => {
      const delayMs = content.length > 100_000 ? 450 : 150;
      const timer = window.setTimeout(() => {
        setHeadings(extractHeadingsFromMarkdown(content));
      }, delayMs);
      return () => window.clearTimeout(timer);
    }, [content, setHeadings]);

    // Auto-clear transient info/success notices after 4.5s
    useEffect(() => {
      if (!notice || notice.kind === "error") return;
      const timer = window.setTimeout(() => showNotice(null), 4500);
      return () => window.clearTimeout(timer);
    }, [notice, showNotice]);

    // Clean up any pending transient timers or rAF callbacks on unmount
    useEffect(() => {
      return () => {
        if (imageNoticeTimerRef.current !== null) {
          window.clearTimeout(imageNoticeTimerRef.current);
          imageNoticeTimerRef.current = null;
        }
        if (jumpRafRef.current !== null) {
          cancelAnimationFrame(jumpRafRef.current);
          jumpRafRef.current = null;
        }
      };
    }, []);

    // Capture & restore approximate scroll ratio when toggling WYSIWYG <-> Source mode
    useEffect(() => {
      if (prevModeRef.current === mode) {
        return;
      }
      prevModeRef.current = mode;

      if (mode === "wysiwyg") {
        const rafId = requestAnimationFrame(() => {
          const scroller = wysiwygScrollRef.current;
          if (!scroller) return;
          const maxScroll = scroller.scrollHeight - scroller.clientHeight;
          if (maxScroll > 0) {
            scroller.scrollTop = lastScrollRatioRef.current * maxScroll;
          }
          setIsScrolled(scroller.scrollTop > 8);
        });
        return () => cancelAnimationFrame(rafId);
      }
      setIsScrolled(false);
    }, [mode]);

    // Restore saved scroll ratio whenever switching tabs (documentVersion changes) in WYSIWYG.
    useEffect(() => {
      const savedRatio = useEditorStore.getState().activeScrollRatio;
      lastScrollRatioRef.current = savedRatio;
      if (mode !== "wysiwyg") {
        setIsScrolled(false);
        return;
      }
      const rafId = requestAnimationFrame(() => {
        const scroller = wysiwygScrollRef.current;
        if (!scroller) return;
        const maxScroll = scroller.scrollHeight - scroller.clientHeight;
        scroller.scrollTop = maxScroll > 0 ? savedRatio * maxScroll : 0;
        setIsScrolled(scroller.scrollTop > 8);
      });
      return () => cancelAnimationFrame(rafId);
    }, [documentVersion, mode]);

    const handleWysiwygScroll = () => {
      const scroller = wysiwygScrollRef.current;
      if (!scroller) return;

      const nextScrolled = scroller.scrollTop > 8;
      setIsScrolled((prev) => (prev === nextScrolled ? prev : nextScrolled));

      const maxScroll = scroller.scrollHeight - scroller.clientHeight;
      const ratio = maxScroll > 0 ? scroller.scrollTop / maxScroll : 0;
      lastScrollRatioRef.current = ratio;
      useEditorStore.getState().setActiveScrollRatio(ratio);

      const headingEls = wysiwygRef.current?.getHeadingElements() ?? [];
      if (headingEls.length === 0) return;

      const scrollerTop = scroller.getBoundingClientRect().top + 80;
      let currentIndex = 0;
      for (let i = 0; i < headingEls.length; i++) {
        if (headingEls[i].getBoundingClientRect().top <= scrollerTop) {
          currentIndex = i;
        } else {
          break;
        }
      }
      setActiveHeadingIndex(currentIndex);
    };

    const handleSourceTopLineChange = (topLine: number) => {
      const ratio = sourceRef.current?.getScrollRatio() ?? 0;
      lastScrollRatioRef.current = ratio;
      useEditorStore.getState().setActiveScrollRatio(ratio);
      if (headings.length === 0) return;
      let currentIndex = 0;
      for (let i = 0; i < headings.length; i++) {
        if (headings[i].line <= topLine) {
          currentIndex = i;
        } else {
          break;
        }
      }
      setActiveHeadingIndex(currentIndex);
    };

    const syncSearchHighlights = useCallback(
      (payload: ActiveSearchPayload | null, forceScroll = false) => {
        activeSearchRef.current = payload;
        const activeMode = useEditorStore.getState().mode;

        if (!payload || !payload.query) {
          wysiwygRef.current?.setSearchHighlight(null);
          sourceRef.current?.setSearchHighlights(null);
          setWysiwygSearchSummary(null);
          return;
        }

        const shouldScroll = forceScroll || payload.scrollToActive;
        if (activeMode === "source") {
          const matches =
            payload.matches.length > 0
              ? payload.matches
              : findTextMatches(useEditorStore.getState().content, payload.query, {
                  caseSensitive: payload.caseSensitive,
                  wholeWord: payload.wholeWord,
                  useRegex: payload.useRegex,
                }).matches;
          sourceRef.current?.setSearchHighlights(
            { matches, activeIndex: payload.activeIndex },
            { scrollToActive: shouldScroll },
          );
        } else {
          const summary = wysiwygRef.current?.setSearchHighlight(
            {
              query: payload.query,
              caseSensitive: payload.caseSensitive,
              wholeWord: payload.wholeWord,
              useRegex: payload.useRegex,
              activeIndex: payload.activeIndex,
            },
            { scrollToActive: shouldScroll },
          );
          if (summary) {
            setWysiwygSearchSummary(summary);
          }
        }
      },
      [],
    );

    const handleEditorReady = useCallback(() => {
      if (activeSearchRef.current) {
        syncSearchHighlights(activeSearchRef.current, true);
      }
    }, [syncSearchHighlights]);

    const handleReplaceCurrent = useCallback(
      (replacement: string, options: FindOptions & { query: string; match?: TextMatch }) => {
        if (useEditorStore.getState().mode === "wysiwyg") {
          const summary = wysiwygRef.current?.replaceActiveMatch(replacement);
          if (summary) {
            setWysiwygSearchSummary(summary);
          }
          return;
        }

        const match = options.match;
        if (!match) return;
        const insert = replaceMatchedFragment(
          match.text,
          replacement,
          options.query,
          {
            caseSensitive: options.caseSensitive,
            wholeWord: options.wholeWord,
            useRegex: options.useRegex,
          },
          { captures: match.captures, namedGroups: match.namedGroups },
        );
        sourceRef.current?.applyTextChanges([{ from: match.start, to: match.end, insert }]);
      },
      [],
    );

    const handleReplaceAll = useCallback(
      (replacement: string, options: FindOptions & { query: string }) => {
        if (useEditorStore.getState().mode === "wysiwyg") {
          const summary = wysiwygRef.current?.replaceAllMatches(replacement);
          if (summary) {
            setWysiwygSearchSummary(summary);
          }
          return;
        }

        const { matches } = findTextMatches(useEditorStore.getState().content, options.query, {
          caseSensitive: options.caseSensitive,
          wholeWord: options.wholeWord,
          useRegex: options.useRegex,
        });
        if (matches.length === 0) return;
        const changes = matches.map((m) => ({
          from: m.start,
          to: m.end,
          insert: replaceMatchedFragment(
            m.text,
            replacement,
            options.query,
            {
              caseSensitive: options.caseSensitive,
              wholeWord: options.wholeWord,
              useRegex: options.useRegex,
            },
            { captures: m.captures, namedGroups: m.namedGroups },
          ),
        }));
        sourceRef.current?.applyTextChanges(changes);
      },
      [],
    );

    const handleCloseFind = useCallback(() => {
      setFindOpen(false);
      const focusActiveEditor = () => {
        if (useEditorStore.getState().mode === "source") {
          sourceRef.current?.focus();
        } else {
          wysiwygRef.current?.focus();
        }
      };
      // Restore focus synchronously (plus a microtask guard after React unmount) so an
      // immediate Ctrl+Z after Esc never races against a 16ms requestAnimationFrame delay.
      focusActiveEditor();
      queueMicrotask(focusActiveEditor);
    }, []);

    const isLarge = isLargeDocument(content, lineCount);
    const showLargeDocPrompt =
      mode === "wysiwyg" && isLarge && dismissedLargeDocVersion !== documentVersion;
    const showAutoSourceBanner =
      mode === "source" && autoSwitchedLargeDoc && dismissedLargeDocVersion !== documentVersion;

    return (
      <div className="taut-print-container flex min-h-0 flex-1 flex-col overflow-hidden">
        {/* Lightweight multi-document tab bar (auto-hidden when only 1 document is open) */}
        <TabBar />

        {/* In-file Find & Replace bar (Ctrl+F / Ctrl+H) */}
        <FindReplaceBar
          open={findOpen}
          showReplace={showReplace}
          mode={mode}
          content={content}
          wysiwygSummary={wysiwygSearchSummary}
          onClose={handleCloseFind}
          onToggleReplace={() => setShowReplace((v) => !v)}
          onSearchChange={syncSearchHighlights}
          onReplaceCurrent={handleReplaceCurrent}
          onReplaceAll={handleReplaceAll}
        />

        <EditorBanners
          notice={notice}
          onDismissNotice={() => showNotice(null)}
          externalConflict={externalConflict}
          filePath={filePath}
          onDismissConflict={() => clearExternalConflict(activeTabId)}
          imageNotice={imageNotice}
          onDismissImageNotice={() => setImageNotice(null)}
          showAutoSourceBanner={showAutoSourceBanner}
          showLargeDocPrompt={showLargeDocPrompt}
          lineCount={lineCount}
          onSwitchMode={setMode}
          onDismissLargeDocBanner={() => setDismissedLargeDocVersion(documentVersion)}
        />

        {/* Main editor surface */}
        {mode === "wysiwyg" ? (
          <div className="taut-print-container relative flex min-h-0 flex-1 flex-col overflow-hidden">
            <div
              aria-hidden="true"
              data-testid="editor-scroll-feather"
              data-visible={isScrolled ? "true" : "false"}
              className="taut-editor-scroll-feather taut-no-print"
            />
            <main
              ref={wysiwygScrollRef}
              onScroll={handleWysiwygScroll}
              onContextMenu={handleEditorContextMenu}
              className="min-h-0 flex-1 overflow-y-auto"
              style={{ backgroundColor: "var(--taut-bg)" }}
            >
              <WysiwygEditor
                ref={wysiwygRef}
                key={documentVersion}
                tabId={activeTabId}
                initialContent={content}
                assetToken={assetToken}
                rootAssetToken={rootAssetToken}
                platform={platform}
                focusMode={focusMode}
                typewriterMode={typewriterMode}
                spellcheck={spellcheckEnabled}
                scrollContainerRef={wysiwygScrollRef}
                canUploadImageToHost={imageHostProvider !== "none" && Boolean(filePath)}
                uploadingImageToHost={uploadingImageToHost}
                onUploadImageToHost={handleUploadImageToHost}
                onSaveImage={handleSavePastedImage}
                onExecuteCommand={(cmd, opts) => void dispatchEditorCommand(cmd, undefined, opts)}
                onChange={handleEditorContentChange}
                onReady={handleEditorReady}
              />
            </main>
          </div>
        ) : (
          <main
            onContextMenu={handleEditorContextMenu}
            className="min-h-0 flex-1 overflow-hidden"
            style={{ backgroundColor: "var(--taut-bg)" }}
          >
            <Suspense
              fallback={
                <div
                  className="flex h-full items-center justify-center text-xs opacity-60"
                  style={{ color: "var(--taut-text-muted)" }}
                >
                  {t("editor.loadingSource")}
                </div>
              }
            >
              <LazySourceEditor
                ref={sourceRef}
                key={documentVersion}
                tabId={activeTabId}
                value={content}
                initialScrollRatio={lastScrollRatioRef.current}
                typewriterMode={typewriterMode}
                spellcheck={spellcheckEnabled}
                onChange={handleEditorContentChange}
                onTopVisibleLineChange={handleSourceTopLineChange}
                onReady={handleEditorReady}
              />
            </Suspense>
          </main>
        )}

        <Suspense fallback={null}>
          {contextMenu && (
            <LazyEditorContextMenu
              position={contextMenu}
              modKey={modKey}
              onClose={handleCloseContextMenu}
              onExecute={(cmd) => void dispatchEditorCommand(cmd)}
            />
          )}

          {insertDialog && (
            <LazyInsertDialog
              kind={insertDialog.kind}
              initialText={insertDialog.initialText}
              onCancel={() => {
                setInsertDialog(null);
                wysiwygRef.current?.focus();
              }}
              onConfirm={handleConfirmInsert}
            />
          )}
        </Suspense>
      </div>
    );
  },
);
