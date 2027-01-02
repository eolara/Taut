import { editorViewCtx, type Editor } from "@milkdown/kit/core";
import { closeHistory } from "@milkdown/kit/prose/history";
import { TextSelection, type EditorState } from "@milkdown/kit/prose/state";
import { isInTable } from "@milkdown/kit/prose/tables";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { isRootRelativeAssetSrc } from "@/services/asset-url";
import { isTauriRuntime, revealLocalImage, trashLocalImage } from "@/services/tauri-api";
import { useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { parseEmojiTriggerInText } from "@/utils/emoji-trigger";
import { parseSlashTriggerInParagraph } from "@/utils/slash-trigger";
import type { EditorCommandId } from "../editor-commands";
import type { EmojiMenuPosition } from "../EmojiPickerMenu";
import type { LightboxImageTarget } from "../ImageLightboxModal";
import type { ImagePopoverTarget } from "../ImagePopover";
import type { LinkPopoverState } from "../LinkPopover";
import { deleteBlockNode } from "../milkdown/blockNodeUtils";
import { executeWysiwygCommand } from "../milkdown/executeWysiwygCommand";
import { tryHandleFootnoteClick } from "../milkdown/footnoteNavigation";
import { isImeComposing } from "../milkdown/imeSafeRules";
import {
  findActiveLinkRange,
  unlinkAtRange,
  updateLinkAtRange,
  type ActiveLinkRange,
} from "../milkdown/linkUtils";
import { getMarkdownHeadingElements } from "../milkdown/tocPlugin";
import type { SelectionToolbarState } from "../SelectionToolbar";
import type { SlashMenuPosition } from "../SlashCommandMenu";
import type { TableAlignment, TableToolbarPosition } from "../TableToolbar";

function isMarkActiveInRange(state: EditorState, markName: string): boolean {
  const markType = state.schema.marks[markName];
  if (!markType) return false;
  const { from, to, empty } = state.selection;
  if (empty) {
    return Boolean(markType.isInSet(state.storedMarks ?? state.selection.$from.marks()));
  }
  return state.doc.rangeHasMark(from, to, markType);
}

function slugifyHeadingText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-");
}

const MODAL_SLASH_COMMANDS = new Set<EditorCommandId>(["paragraph.table", "format.link"]);

export interface UseFloatingToolbarsParams {
  containerRef: RefObject<HTMLDivElement | null>;
  editorInstanceRef: RefObject<Editor | null>;
  assetTokenRef: RefObject<string | null>;
  rootAssetTokenRef?: RefObject<string | null>;
  scrollContainerRef?: RefObject<HTMLElement | null>;
  onExecuteCommand?: (
    commandId: EditorCommandId,
    options?: { pendingDeleteRange?: { from: number; to: number } },
  ) => void;
}

/**
 * Coordinates WYSIWYG floating contextual UI: TableToolbar, LinkPopover,
 * ImagePopover, SlashCommandMenu (`/`), SelectionToolbar, and GFM footnote click jumps.
 */
export function useFloatingToolbars({
  containerRef,
  editorInstanceRef,
  assetTokenRef,
  rootAssetTokenRef,
  scrollContainerRef,
  onExecuteCommand,
}: UseFloatingToolbarsParams) {
  const selectionToolbarEnabled = useSettingsStore((s) => s.selectionToolbar);
  const [tableToolbarPos, setTableToolbarPos] = useState<TableToolbarPosition | null>(null);
  const [tableToolbarExpanded, setTableToolbarExpanded] = useState(false);
  const [linkPopoverState, setLinkPopoverState] = useState<LinkPopoverState | null>(null);
  const [imagePopoverTarget, setImagePopoverTarget] = useState<ImagePopoverTarget | null>(null);
  const [lightboxImage, setLightboxImage] = useState<LightboxImageTarget | null>(null);
  const [slashMenuState, setSlashMenuState] = useState<SlashMenuPosition | null>(null);
  const [emojiMenuState, setEmojiMenuState] = useState<EmojiMenuPosition | null>(null);
  const [selectionToolbarState, setSelectionToolbarState] = useState<SelectionToolbarState | null>(
    null,
  );
  const activeTableElRef = useRef<HTMLTableElement | null>(null);
  const activeImageElRef = useRef<HTMLImageElement | null>(null);
  const toolbarRafRef = useRef<number | null>(null);
  const imageRafRef = useRef<number | null>(null);
  const latestLinkKeyRef = useRef<string | null>(null);
  const dismissedLinkKeyRef = useRef<string | null>(null);
  const dismissedSlashKeyRef = useRef<string | null>(null);
  const dismissedEmojiKeyRef = useRef<string | null>(null);
  const dismissedSelectionKeyRef = useRef<string | null>(null);
  const onExecuteCommandRef = useRef(onExecuteCommand);
  onExecuteCommandRef.current = onExecuteCommand;

  const updateTableToolbar = useCallback(() => {
    const container = containerRef.current;
    if (!container) {
      activeTableElRef.current = null;
      setTableToolbarPos(null);
      setTableToolbarExpanded(false);
      return;
    }

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.anchorNode || !container.contains(sel.anchorNode)) {
      activeTableElRef.current = null;
      setTableToolbarPos(null);
      setTableToolbarExpanded(false);
      return;
    }

    const anchorEl =
      sel.anchorNode instanceof HTMLElement ? sel.anchorNode : sel.anchorNode.parentElement;
    const tableEl = anchorEl?.closest("table");
    if (!tableEl || !container.contains(tableEl)) {
      activeTableElRef.current = null;
      setTableToolbarPos(null);
      setTableToolbarExpanded(false);
      return;
    }

    const tableRect = tableEl.getBoundingClientRect();
    const scroller = scrollContainerRef?.current;
    const scrollerRect = scroller
      ? scroller.getBoundingClientRect()
      : { top: 44, bottom: window.innerHeight - 28, left: 0, right: window.innerWidth };

    if (tableRect.bottom < scrollerRect.top + 16 || tableRect.top > scrollerRect.bottom - 16) {
      setTableToolbarPos(null);
      setTableToolbarExpanded(false);
      return;
    }

    if (activeTableElRef.current !== tableEl) {
      activeTableElRef.current = tableEl;
      setTableToolbarExpanded(false);
    }

    const rightEdge = Math.min(tableRect.right, scrollerRect.right - 8);
    const minLeft = scrollerRect.left + 8;
    const minTop = scrollerRect.top + 6;
    const cellEl = anchorEl?.closest<HTMLElement>("td, th");
    const rawAlign = (
      cellEl?.style.textAlign ||
      cellEl?.getAttribute("align") ||
      "left"
    ).toLowerCase();
    const activeAlign: TableAlignment =
      rawAlign === "center" || rawAlign === "right" ? rawAlign : "left";

    setTableToolbarPos({ rightEdge, minLeft, tableTop: tableRect.top, minTop, activeAlign });
  }, [containerRef, scrollContainerRef]);

  const updateLinkPopover = useCallback(
    (explicitAnchorEl?: HTMLAnchorElement | null) => {
      const container = containerRef.current;
      const editor = editorInstanceRef.current;
      if (!container || !editor) {
        setLinkPopoverState(null);
        return;
      }

      // Keep popover mounted while the user is actively typing inside its inline edit form.
      const activeEl = document.activeElement;
      if (
        !explicitAnchorEl &&
        activeEl instanceof Element &&
        activeEl.closest('[data-taut-link-popover="true"]')
      ) {
        return;
      }

      let view;
      try {
        view = editor.ctx.get(editorViewCtx);
      } catch {
        setLinkPopoverState(null);
        return;
      }

      const sel = window.getSelection();
      let anchorEl: HTMLAnchorElement | null = explicitAnchorEl ?? null;
      if (
        !anchorEl &&
        sel &&
        sel.rangeCount > 0 &&
        sel.anchorNode &&
        container.contains(sel.anchorNode)
      ) {
        const domNode =
          sel.anchorNode instanceof HTMLElement ? sel.anchorNode : sel.anchorNode.parentElement;
        anchorEl = domNode?.closest<HTMLAnchorElement>("a[href]") ?? null;
      }

      if (!anchorEl || !container.contains(anchorEl)) {
        latestLinkKeyRef.current = null;
        dismissedLinkKeyRef.current = null;
        setLinkPopoverState(null);
        return;
      }

      const range = findActiveLinkRange(view.state, {
        includeBoundaryBefore: Boolean(explicitAnchorEl),
      });
      if (!range) {
        latestLinkKeyRef.current = null;
        dismissedLinkKeyRef.current = null;
        setLinkPopoverState(null);
        return;
      }

      const rangeKey = `${range.from}:${range.to}:${range.href}`;
      latestLinkKeyRef.current = rangeKey;
      if (explicitAnchorEl) {
        dismissedLinkKeyRef.current = null;
      } else if (dismissedLinkKeyRef.current === rangeKey) {
        setLinkPopoverState(null);
        return;
      }

      const rect = anchorEl.getBoundingClientRect();
      const scroller = scrollContainerRef?.current;
      const scrollerRect = scroller
        ? scroller.getBoundingClientRect()
        : { top: 44, bottom: window.innerHeight - 28 };
      if (rect.bottom < scrollerRect.top + 8 || rect.top > scrollerRect.bottom - 8) {
        setLinkPopoverState(null);
        return;
      }

      setLinkPopoverState({
        range,
        anchorRect: {
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
          right: rect.right,
        },
      });
    },
    [containerRef, editorInstanceRef, scrollContainerRef],
  );

  const handleOpenLinkHref = useCallback(
    (rawHref: string) => {
      const href = rawHref.trim();
      if (!href) return;

      if (href.startsWith("#")) {
        const container = containerRef.current;
        if (!container) return;
        let targetSlug = href.slice(1);
        try {
          targetSlug = decodeURIComponent(targetSlug);
        } catch {
          // Keep raw fragment if malformed
        }
        const normalizedTarget = slugifyHeadingText(targetSlug);
        const headings = getMarkdownHeadingElements(container);
        const slugCounts = new Map<string, number>();
        const matched = headings.find((h) => {
          const base = slugifyHeadingText(h.textContent ?? "");
          const count = slugCounts.get(base) ?? 0;
          slugCounts.set(base, count + 1);
          const uniqueSlug = count === 0 ? base : `${base}-${count}`;
          return uniqueSlug === normalizedTarget;
        });
        matched?.scrollIntoView({ behavior: "smooth", block: "start" });
        setLinkPopoverState(null);
        return;
      }

      if (/^(?:https?:|mailto:)/i.test(href)) {
        if (isTauriRuntime()) {
          void openUrl(href);
        } else {
          window.open(href, "_blank", "noopener,noreferrer");
        }
      }
    },
    [containerRef],
  );

  const handleSaveLink = useCallback(
    (range: ActiveLinkRange, next: { text: string; href: string }) => {
      const editor = editorInstanceRef.current;
      if (!editor) return;
      const view = editor.ctx.get(editorViewCtx);
      updateLinkAtRange(view, range, next);
      view.focus();
      if (toolbarRafRef.current !== null) {
        cancelAnimationFrame(toolbarRafRef.current);
      }
      toolbarRafRef.current = requestAnimationFrame(() => {
        toolbarRafRef.current = null;
        updateLinkPopover();
      });
    },
    [editorInstanceRef, updateLinkPopover],
  );

  const handleUnlink = useCallback(
    (range: ActiveLinkRange) => {
      const editor = editorInstanceRef.current;
      if (!editor) return;
      const view = editor.ctx.get(editorViewCtx);
      unlinkAtRange(view, range);
      setLinkPopoverState(null);
      view.focus();
    },
    [editorInstanceRef],
  );

  const openImagePopoverForElement = useCallback(
    (imgEl: HTMLImageElement) => {
      const container = containerRef.current;
      const editor = editorInstanceRef.current;
      if (!container || !editor || !container.contains(imgEl)) {
        setImagePopoverTarget(null);
        activeImageElRef.current = null;
        return;
      }
      let view;
      try {
        view = editor.ctx.get(editorViewCtx);
      } catch {
        setImagePopoverTarget(null);
        return;
      }
      let pos: number;
      try {
        const frameEl = imgEl.closest(".taut-image-frame") ?? imgEl;
        pos = view.posAtDOM(frameEl, 0);
      } catch {
        setImagePopoverTarget(null);
        return;
      }
      let node = view.state.doc.nodeAt(pos);
      if (!node || node.type.name !== "image") {
        const prevNode = pos > 0 ? view.state.doc.nodeAt(pos - 1) : null;
        if (prevNode && prevNode.type.name === "image") {
          pos -= 1;
          node = prevNode;
        } else {
          setImagePopoverTarget(null);
          return;
        }
      }
      if (!String(node.attrs.src ?? "").trim()) {
        setImagePopoverTarget(null);
        activeImageElRef.current = null;
        return;
      }

      const rect = imgEl.getBoundingClientRect();
      const scroller = scrollContainerRef?.current;
      const scrollerRect = scroller
        ? scroller.getBoundingClientRect()
        : { top: 44, bottom: window.innerHeight - 28 };
      if (rect.bottom < scrollerRect.top + 8 || rect.top > scrollerRect.bottom - 8) {
        setImagePopoverTarget(null);
        return;
      }

      activeImageElRef.current = imgEl;
      setLinkPopoverState(null);
      setImagePopoverTarget({
        pos,
        nodeSize: node.nodeSize,
        src: String(node.attrs.src ?? ""),
        alt: String(node.attrs.alt ?? ""),
        title: String(node.attrs.title ?? ""),
        anchorRect: {
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
          right: rect.right,
        },
      });
    },
    [containerRef, editorInstanceRef, scrollContainerRef],
  );

  const handleUpdateImage = useCallback(
    (target: ImagePopoverTarget, next: { src: string; alt: string }) => {
      const editor = editorInstanceRef.current;
      if (!editor) return;
      const view = editor.ctx.get(editorViewCtx);
      const node = view.state.doc.nodeAt(target.pos);
      if (!node || node.type.name !== "image") {
        setImagePopoverTarget(null);
        return;
      }
      view.dispatch(
        closeHistory(view.state.tr).setNodeMarkup(target.pos, undefined, {
          ...node.attrs,
          src: next.src,
          alt: next.alt,
        }),
      );
      view.focus();
      if (imageRafRef.current !== null) {
        cancelAnimationFrame(imageRafRef.current);
      }
      imageRafRef.current = requestAnimationFrame(() => {
        imageRafRef.current = null;
        const el = activeImageElRef.current;
        if (el && containerRef.current?.contains(el)) {
          openImagePopoverForElement(el);
        } else {
          setImagePopoverTarget(null);
        }
      });
    },
    [containerRef, editorInstanceRef, openImagePopoverForElement],
  );

  const handleRevealImage = useCallback(
    (rawSrc: string) => {
      const isRootRel = isRootRelativeAssetSrc(rawSrc);
      const token = isRootRel ? (rootAssetTokenRef?.current ?? null) : assetTokenRef.current;
      if (!token) return;
      const targetPath = isRootRel ? rawSrc.trim().replace(/^\/+/, "") : rawSrc;
      void revealLocalImage(token, targetPath).catch((err) => {
        useEditorStore.getState().showNotice({
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        });
      });
    },
    [assetTokenRef, rootAssetTokenRef],
  );

  const handleDeleteImageNode = useCallback(
    (target: ImagePopoverTarget) => {
      const editor = editorInstanceRef.current;
      if (!editor) return;
      const view = editor.ctx.get(editorViewCtx);
      const node = view.state.doc.nodeAt(target.pos);
      if (node && node.type.name === "image") {
        deleteBlockNode(view, target.pos, node.nodeSize);
      }
      if (imageRafRef.current !== null) {
        cancelAnimationFrame(imageRafRef.current);
        imageRafRef.current = null;
      }
      activeImageElRef.current = null;
      setImagePopoverTarget(null);
    },
    [editorInstanceRef],
  );

  const handleDeleteAndTrashImage = useCallback(
    (target: ImagePopoverTarget) => {
      const currentDocPath = useEditorStore.getState().filePath;
      handleDeleteImageNode(target);
      if (!currentDocPath) return;
      void trashLocalImage(currentDocPath, target.src).catch((err) => {
        useEditorStore.getState().showNotice({
          kind: "error",
          text: err instanceof Error ? err.message : String(err),
        });
      });
    },
    [handleDeleteImageNode],
  );

  const toggleTableToolbarExpanded = useCallback(() => {
    setTableToolbarExpanded((prev) => !prev);
  }, []);

  const handleTableAction = useCallback(
    (commandId: EditorCommandId) => {
      const editor = editorInstanceRef.current;
      if (!editor) return;
      if (commandId === "table.deleteTable") {
        setTableToolbarExpanded(false);
      }
      void executeWysiwygCommand(editor, commandId).then(() => {
        if (toolbarRafRef.current !== null) {
          cancelAnimationFrame(toolbarRafRef.current);
        }
        toolbarRafRef.current = requestAnimationFrame(() => {
          toolbarRafRef.current = null;
          updateTableToolbar();
        });
      });
    },
    [editorInstanceRef, updateTableToolbar],
  );

  const getCurrentLinkKey = useCallback((): string | null => {
    const editor = editorInstanceRef.current;
    if (!editor) return null;
    try {
      const view = editor.ctx.get(editorViewCtx);
      const range = findActiveLinkRange(view.state, { includeBoundaryBefore: true });
      return range ? `${range.from}:${range.to}:${range.href}` : null;
    } catch {
      return null;
    }
  }, [editorInstanceRef]);

  const closeLinkPopover = useCallback(() => {
    if (toolbarRafRef.current !== null) {
      cancelAnimationFrame(toolbarRafRef.current);
      toolbarRafRef.current = null;
    }
    const activeKey = latestLinkKeyRef.current ?? getCurrentLinkKey();
    latestLinkKeyRef.current = activeKey;
    dismissedLinkKeyRef.current = activeKey;
    setLinkPopoverState(null);
  }, [getCurrentLinkKey]);
  const closeImagePopover = useCallback(() => {
    if (imageRafRef.current !== null) {
      cancelAnimationFrame(imageRafRef.current);
      imageRafRef.current = null;
    }
    activeImageElRef.current = null;
    setImagePopoverTarget(null);
  }, []);

  const openImageLightboxFromTarget = useCallback((target: ImagePopoverTarget) => {
    if (imageRafRef.current !== null) {
      cancelAnimationFrame(imageRafRef.current);
      imageRafRef.current = null;
    }
    const resolvedSrc =
      activeImageElRef.current?.currentSrc || activeImageElRef.current?.src || target.src;
    setImagePopoverTarget(null);
    setLightboxImage({ src: resolvedSrc, alt: target.alt });
  }, []);

  const closeImageLightbox = useCallback(() => {
    setLightboxImage(null);
  }, []);

  const updateSlashMenu = useCallback((): boolean => {
    const container = containerRef.current;
    const editor = editorInstanceRef.current;
    if (!container || !editor) {
      setSlashMenuState(null);
      return false;
    }

    let view;
    try {
      view = editor.ctx.get(editorViewCtx);
    } catch {
      setSlashMenuState(null);
      return false;
    }

    if (
      isImeComposing(view) ||
      !view.hasFocus() ||
      document.querySelector('[role="dialog"][aria-modal="true"]')
    ) {
      setSlashMenuState(null);
      return false;
    }

    const { selection } = view.state;
    if (!(selection instanceof TextSelection) || !selection.empty) {
      dismissedSlashKeyRef.current = null;
      setSlashMenuState(null);
      return false;
    }

    const { $from } = selection;
    if (
      $from.depth !== 1 ||
      $from.parent.type.name !== "paragraph" ||
      $from.parent.type.spec.code ||
      isInTable(view.state)
    ) {
      dismissedSlashKeyRef.current = null;
      setSlashMenuState(null);
      return false;
    }

    const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\n", "\uFFFC");
    const textAfter = $from.parent.textBetween(
      $from.parentOffset,
      $from.parent.content.size,
      "\n",
      "\uFFFC",
    );
    const match = parseSlashTriggerInParagraph(textBefore, textAfter);

    if (!match) {
      dismissedSlashKeyRef.current = null;
      setSlashMenuState(null);
      return false;
    }

    const from = selection.from - match.triggerLength;
    const to = selection.from;
    const slashKey = `${from}:${match.query}`;
    if (dismissedSlashKeyRef.current === slashKey) {
      setSlashMenuState(null);
      return false;
    }

    let coords;
    try {
      coords = view.coordsAtPos(from);
    } catch {
      setSlashMenuState(null);
      return false;
    }

    const scroller = scrollContainerRef?.current;
    const scrollerRect = scroller
      ? scroller.getBoundingClientRect()
      : { top: 44, bottom: window.innerHeight - 28 };
    if (coords.bottom < scrollerRect.top || coords.top > scrollerRect.bottom) {
      setSlashMenuState(null);
      return false;
    }

    setSlashMenuState({
      from,
      to,
      query: match.query,
      anchorRect: {
        top: coords.top,
        bottom: coords.bottom,
        left: coords.left,
      },
    });
    return true;
  }, [containerRef, editorInstanceRef, scrollContainerRef]);

  const updateEmojiMenu = useCallback(
    (slashActive: boolean): boolean => {
      const container = containerRef.current;
      const editor = editorInstanceRef.current;
      if (slashActive || !container || !editor) {
        setEmojiMenuState(null);
        return false;
      }

      let view;
      try {
        view = editor.ctx.get(editorViewCtx);
      } catch {
        setEmojiMenuState(null);
        return false;
      }

      if (
        isImeComposing(view) ||
        !view.hasFocus() ||
        document.querySelector('[role="dialog"][aria-modal="true"]')
      ) {
        setEmojiMenuState(null);
        return false;
      }

      const { selection } = view.state;
      if (!(selection instanceof TextSelection) || !selection.empty) {
        dismissedEmojiKeyRef.current = null;
        setEmojiMenuState(null);
        return false;
      }

      const { $from } = selection;
      if ($from.parent.type.spec.code) {
        dismissedEmojiKeyRef.current = null;
        setEmojiMenuState(null);
        return false;
      }
      const inlineCodeMark = view.state.schema.marks.inlineCode;
      if (inlineCodeMark && inlineCodeMark.isInSet($from.marks())) {
        dismissedEmojiKeyRef.current = null;
        setEmojiMenuState(null);
        return false;
      }

      const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\n", "\uFFFC");
      const match = parseEmojiTriggerInText(textBefore);
      if (!match) {
        dismissedEmojiKeyRef.current = null;
        setEmojiMenuState(null);
        return false;
      }

      const from = selection.from - match.triggerLength;
      const to = selection.from;
      const emojiKey = `${from}:${match.query}`;
      if (dismissedEmojiKeyRef.current === emojiKey) {
        setEmojiMenuState(null);
        return false;
      }

      let coords;
      try {
        coords = view.coordsAtPos(from);
      } catch {
        setEmojiMenuState(null);
        return false;
      }

      const scroller = scrollContainerRef?.current;
      const scrollerRect = scroller
        ? scroller.getBoundingClientRect()
        : { top: 44, bottom: window.innerHeight - 28 };
      if (coords.bottom < scrollerRect.top || coords.top > scrollerRect.bottom) {
        setEmojiMenuState(null);
        return false;
      }

      setEmojiMenuState({
        from,
        to,
        query: match.query,
        anchorRect: {
          top: coords.top,
          bottom: coords.bottom,
          left: coords.left,
        },
      });
      return true;
    },
    [containerRef, editorInstanceRef, scrollContainerRef],
  );

  const updateSelectionToolbar = useCallback(
    (slashActive: boolean) => {
      const container = containerRef.current;
      const editor = editorInstanceRef.current;
      if (!selectionToolbarEnabled || slashActive || !container || !editor) {
        setSelectionToolbarState(null);
        return;
      }

      if (activeImageElRef.current) {
        setSelectionToolbarState(null);
        return;
      }

      let view;
      try {
        view = editor.ctx.get(editorViewCtx);
      } catch {
        setSelectionToolbarState(null);
        return;
      }

      if (isImeComposing(view) || document.querySelector('[role="dialog"][aria-modal="true"]')) {
        setSelectionToolbarState(null);
        return;
      }

      const { selection } = view.state;
      if (!(selection instanceof TextSelection) || selection.empty) {
        dismissedSelectionKeyRef.current = null;
        setSelectionToolbarState(null);
        return;
      }

      const { from, to, $from } = selection;
      if ($from.parent.type.spec.code) {
        setSelectionToolbarState(null);
        return;
      }

      const selKey = `${from}:${to}`;
      if (dismissedSelectionKeyRef.current === selKey) {
        setSelectionToolbarState(null);
        return;
      }

      const domSel = window.getSelection();
      if (
        !domSel ||
        domSel.rangeCount === 0 ||
        !domSel.anchorNode ||
        !container.contains(domSel.anchorNode)
      ) {
        setSelectionToolbarState(null);
        return;
      }

      const rangeRect = domSel.getRangeAt(0).getBoundingClientRect();
      if (rangeRect.width === 0 && rangeRect.height === 0) {
        setSelectionToolbarState(null);
        return;
      }

      const scroller = scrollContainerRef?.current;
      const scrollerRect = scroller
        ? scroller.getBoundingClientRect()
        : { top: 44, bottom: window.innerHeight - 28 };
      if (rangeRect.bottom < scrollerRect.top + 4 || rangeRect.top > scrollerRect.bottom - 4) {
        setSelectionToolbarState(null);
        return;
      }

      setSelectionToolbarState({
        anchorRect: {
          top: rangeRect.top,
          bottom: rangeRect.bottom,
          left: rangeRect.left,
          right: rangeRect.right,
        },
        marks: {
          bold: isMarkActiveInRange(view.state, "strong"),
          italic: isMarkActiveInRange(view.state, "emphasis"),
          strike: isMarkActiveInRange(view.state, "strike_through"),
          highlight: isMarkActiveInRange(view.state, "highlight"),
          inlineCode: isMarkActiveInRange(view.state, "inlineCode"),
          link: isMarkActiveInRange(view.state, "link"),
        },
      });
    },
    [containerRef, editorInstanceRef, scrollContainerRef, selectionToolbarEnabled],
  );

  const closeSlashMenu = useCallback(() => {
    setSlashMenuState((prev) => {
      if (prev) {
        dismissedSlashKeyRef.current = `${prev.from}:${prev.query}`;
      }
      return null;
    });
  }, []);

  const closeEmojiMenu = useCallback(() => {
    setEmojiMenuState((prev) => {
      if (prev) {
        dismissedEmojiKeyRef.current = `${prev.from}:${prev.query}`;
      }
      return null;
    });
  }, []);

  const handleSelectEmoji = useCallback(
    (emoji: string, range: { from: number; to: number }) => {
      const editor = editorInstanceRef.current;
      setEmojiMenuState(null);
      dismissedEmojiKeyRef.current = null;
      if (!editor) return;

      try {
        const view = editor.ctx.get(editorViewCtx);
        let targetFrom = range.from;
        let targetTo = range.to;
        const { selection } = view.state;
        if (selection instanceof TextSelection && selection.empty) {
          const { $from } = selection;
          const liveBefore = $from.parent.textBetween(0, $from.parentOffset, "\n", "\uFFFC");
          const liveMatch = parseEmojiTriggerInText(liveBefore);
          if (liveMatch) {
            targetFrom = selection.from - liveMatch.triggerLength;
            targetTo = selection.from;
          }
        }
        const safeFrom = Math.max(0, Math.min(targetFrom, view.state.doc.content.size));
        const safeTo = Math.max(safeFrom, Math.min(targetTo, view.state.doc.content.size));
        view.dispatch(view.state.tr.insertText(emoji, safeFrom, safeTo).scrollIntoView());
        view.focus();
      } catch {
        // Ignore if editor view is already unmounted
      }
    },
    [editorInstanceRef],
  );

  const handleSelectSlashCommand = useCallback(
    (commandId: EditorCommandId, range: { from: number; to: number }) => {
      const editor = editorInstanceRef.current;
      setSlashMenuState(null);
      dismissedSlashKeyRef.current = null;
      if (!editor) return;

      let liveRange = range;
      let liveQuery: string | null = null;
      try {
        const view = editor.ctx.get(editorViewCtx);
        const { selection } = view.state;
        if (selection instanceof TextSelection && selection.empty) {
          const { $from } = selection;
          const liveBefore = $from.parent.textBetween(0, $from.parentOffset, "\n", "\uFFFC");
          const liveAfter = $from.parent.textBetween(
            $from.parentOffset,
            $from.parent.content.size,
            "\n",
            "\uFFFC",
          );
          const liveMatch = parseSlashTriggerInParagraph(liveBefore, liveAfter);
          if (liveMatch) {
            liveRange = {
              from: selection.from - liveMatch.triggerLength,
              to: selection.from,
            };
            liveQuery = liveMatch.query;
          }
        }

        // For modal-backed insertions (/table, /link, /image), defer deleting `/query` until
        // the user confirms the dialog so pressing Esc leaves the original text intact.
        if (onExecuteCommandRef.current && MODAL_SLASH_COMMANDS.has(commandId)) {
          if (liveQuery !== null) {
            dismissedSlashKeyRef.current = `${liveRange.from}:${liveQuery}`;
          }
          onExecuteCommandRef.current(commandId, { pendingDeleteRange: liveRange });
          return;
        }

        const safeFrom = Math.max(0, Math.min(liveRange.from, view.state.doc.content.size));
        const safeTo = Math.max(safeFrom, Math.min(liveRange.to, view.state.doc.content.size));
        if (safeTo > safeFrom) {
          view.dispatch(view.state.tr.delete(safeFrom, safeTo).scrollIntoView());
        }
        view.focus();
      } catch {
        return;
      }

      if (onExecuteCommandRef.current) {
        onExecuteCommandRef.current(commandId);
      } else {
        void executeWysiwygCommand(editor, commandId);
      }
    },
    [editorInstanceRef],
  );

  const handleSelectionAction = useCallback(
    (commandId: EditorCommandId) => {
      const editor = editorInstanceRef.current;
      if (!editor) return;

      if (commandId === "format.link" || commandId === "format.inlineMath") {
        setSelectionToolbarState(null);
      }

      if (onExecuteCommandRef.current) {
        onExecuteCommandRef.current(commandId);
      } else {
        void executeWysiwygCommand(editor, commandId);
      }

      if (commandId !== "format.link" && commandId !== "format.inlineMath") {
        if (toolbarRafRef.current !== null) {
          cancelAnimationFrame(toolbarRafRef.current);
        }
        toolbarRafRef.current = requestAnimationFrame(() => {
          toolbarRafRef.current = null;
          updateSelectionToolbar(false);
        });
      }
    },
    [editorInstanceRef, updateSelectionToolbar],
  );

  useEffect(() => {
    if (!selectionToolbarEnabled) {
      setSelectionToolbarState(null);
    }
  }, [selectionToolbarEnabled]);

  useEffect(() => {
    const container = containerRef.current;
    const scroller = scrollContainerRef?.current;
    if (!container) return;

    const scheduleToolbarRefresh = (explicitAnchor?: HTMLAnchorElement | null) => {
      if (toolbarRafRef.current !== null) {
        cancelAnimationFrame(toolbarRafRef.current);
      }
      if (explicitAnchor) {
        dismissedLinkKeyRef.current = null;
      }
      toolbarRafRef.current = requestAnimationFrame(() => {
        toolbarRafRef.current = null;
        updateTableToolbar();
        updateLinkPopover(explicitAnchor);
        const slashActive = updateSlashMenu();
        const emojiActive = updateEmojiMenu(slashActive);
        updateSelectionToolbar(slashActive || emojiActive);
      });
    };

    const handleClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;

      if (target?.closest('[data-taut-image-resize="true"]')) {
        return;
      }

      if (tryHandleFootnoteClick(container, target, event)) {
        return;
      }

      const imgEl = target?.closest<HTMLImageElement>("img.taut-image");
      if (imgEl) {
        event.preventDefault();
        openImagePopoverForElement(imgEl);
        return;
      }
      activeImageElRef.current = null;
      setImagePopoverTarget(null);

      const anchor = target?.closest<HTMLAnchorElement>("a[href]");
      if (anchor) {
        event.preventDefault();
        const href = anchor.getAttribute("href")?.trim() ?? "";
        if (event.ctrlKey || event.metaKey || anchor.closest(".taut-raw-html")) {
          handleOpenLinkHref(href);
          return;
        }
        scheduleToolbarRefresh(anchor);
        return;
      }
      scheduleToolbarRefresh();
    };

    const handleDblClick = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-taut-image-resize="true"]')) {
        return;
      }
      const imgEl = target?.closest<HTMLImageElement>("img.taut-image");
      if (!imgEl || !container.contains(imgEl)) {
        return;
      }
      event.preventDefault();
      setImagePopoverTarget(null);
      setLightboxImage({
        src: imgEl.currentSrc || imgEl.src,
        alt: imgEl.alt || "",
      });
    };

    const handleOutsideMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (!(target instanceof Element && target.closest('[data-taut-table-toolbar="true"]'))) {
        setTableToolbarExpanded(false);
      }
      if (
        target instanceof Element &&
        (target.closest('[data-taut-link-popover="true"]') ||
          target.closest('[data-taut-image-popover="true"]') ||
          target.closest('[data-taut-slash-menu="true"]') ||
          target.closest('[data-taut-emoji-menu="true"]') ||
          target.closest('[data-taut-selection-toolbar="true"]'))
      ) {
        return;
      }
      if (!container.contains(target)) {
        closeLinkPopover();
        setSlashMenuState(null);
        setEmojiMenuState(null);
        setSelectionToolbarState(null);
        activeImageElRef.current = null;
        setImagePopoverTarget(null);
      }
    };

    const handleScrollOrResize = () => {
      scheduleToolbarRefresh();
      const el = activeImageElRef.current;
      if (el && container.contains(el)) {
        openImagePopoverForElement(el);
      }
    };

    const scheduleUpdate = () => scheduleToolbarRefresh();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (toolbarRafRef.current !== null) {
          cancelAnimationFrame(toolbarRafRef.current);
          toolbarRafRef.current = null;
        }
        if (imageRafRef.current !== null) {
          cancelAnimationFrame(imageRafRef.current);
          imageRafRef.current = null;
        }
        const activeKey = latestLinkKeyRef.current ?? getCurrentLinkKey();
        if (activeKey) {
          latestLinkKeyRef.current = activeKey;
          dismissedLinkKeyRef.current = activeKey;
        }
        const editor = editorInstanceRef.current;
        if (editor) {
          try {
            const sel = editor.ctx.get(editorViewCtx).state.selection;
            if (!sel.empty) {
              dismissedSelectionKeyRef.current = `${sel.from}:${sel.to}`;
            }
          } catch {
            // ignore
          }
        }
        setLinkPopoverState(null);
        setSelectionToolbarState(null);
        setTableToolbarExpanded(false);
        return;
      }

      // Auto-collapse expanded table toolbar as soon as the user resumes typing inside the editor.
      if (
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.target instanceof Node &&
        container.contains(event.target) &&
        (event.key.length === 1 ||
          event.key === "Enter" ||
          event.key === "Backspace" ||
          event.key === "Delete" ||
          event.key === "Tab")
      ) {
        setTableToolbarExpanded(false);
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === "Escape") return;
      scheduleUpdate();
    };

    document.addEventListener("selectionchange", scheduleUpdate);
    document.addEventListener("mousedown", handleOutsideMouseDown);
    window.addEventListener("keydown", handleKeyDown);
    container.addEventListener("click", handleClick);
    container.addEventListener("dblclick", handleDblClick);
    container.addEventListener("keyup", handleKeyUp);
    container.addEventListener("input", scheduleUpdate);
    scroller?.addEventListener("scroll", handleScrollOrResize, { passive: true });
    window.addEventListener("scroll", handleScrollOrResize, { capture: true, passive: true });
    window.addEventListener("resize", handleScrollOrResize);

    return () => {
      if (toolbarRafRef.current !== null) {
        cancelAnimationFrame(toolbarRafRef.current);
        toolbarRafRef.current = null;
      }
      if (imageRafRef.current !== null) {
        cancelAnimationFrame(imageRafRef.current);
        imageRafRef.current = null;
      }
      document.removeEventListener("selectionchange", scheduleUpdate);
      document.removeEventListener("mousedown", handleOutsideMouseDown);
      window.removeEventListener("keydown", handleKeyDown);
      container.removeEventListener("click", handleClick);
      container.removeEventListener("dblclick", handleDblClick);
      container.removeEventListener("keyup", handleKeyUp);
      container.removeEventListener("input", scheduleUpdate);
      scroller?.removeEventListener("scroll", handleScrollOrResize);
      window.removeEventListener("scroll", handleScrollOrResize, { capture: true });
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [
    closeLinkPopover,
    containerRef,
    editorInstanceRef,
    getCurrentLinkKey,
    handleOpenLinkHref,
    openImagePopoverForElement,
    scrollContainerRef,
    updateEmojiMenu,
    updateLinkPopover,
    updateSelectionToolbar,
    updateSlashMenu,
    updateTableToolbar,
  ]);

  return {
    tableToolbarPos,
    tableToolbarExpanded,
    toggleTableToolbarExpanded,
    linkPopoverState,
    imagePopoverTarget,
    lightboxImage,
    slashMenuState,
    emojiMenuState,
    selectionToolbarState,
    handleTableAction,
    handleOpenLinkHref,
    handleSaveLink,
    handleUnlink,
    handleUpdateImage,
    handleRevealImage,
    handleDeleteImageNode,
    handleDeleteAndTrashImage,
    handleSelectSlashCommand,
    handleSelectEmoji,
    handleSelectionAction,
    closeLinkPopover,
    closeImagePopover,
    closeSlashMenu,
    closeEmojiMenu,
    openImageLightboxFromTarget,
    closeImageLightbox,
  };
}
