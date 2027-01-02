import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderTree,
  LayoutList,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAnyModalOpen } from "@/hooks/useAnyModalOpen";
import { useI18n } from "@/i18n/useI18n";
import {
  confirmDiscardIfDirty,
  openDocumentFromPath,
  openRecentFileWithGuard,
  openRecentWorkspace,
  syncActiveTabWatchAndCheckConflict,
  syncOpenTabWatchers,
} from "@/services/document-actions";
import {
  createWorkspaceDir,
  createWorkspaceFile,
  deleteWorkspaceEntry,
  isTauriRuntime,
  listRecentFileArticles,
  listWorkspaceArticles,
  moveWorkspaceEntry,
  openNewWindow,
  openWorkspace,
  pickOpenWorkspaceDialog,
  refreshWorkspaceTree,
  renameWorkspaceEntry,
  revealInExplorer,
  type FileNode,
  type RecentEntry,
  type WorkspaceArticleMeta,
} from "@/services/tauri-api";
import { useEditorStore } from "@/stores/editorStore";
import { useRecentStore } from "@/stores/recentStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { formatRelativeArticleDate, splitFileNameAndExtension } from "@/utils/article-format";
import {
  filterAndFlattenFileTree,
  flattenFileTree,
  normalizePathForCompare,
} from "@/utils/file-tree";

const ROW_HEIGHT = 28;
const ARTICLE_ROW_HEIGHT = 82;
const OVERSCAN = 8;
const DRAG_AUTO_EXPAND_MS = 450;

function isSameOrDescendantPath(candidatePath: string, ancestorPath: string): boolean {
  const normCand = normalizePathForCompare(candidatePath).replace(/\/+$/, "");
  const normAnc = normalizePathForCompare(ancestorPath).replace(/\/+$/, "");
  if (!normCand || !normAnc) return false;
  return normCand === normAnc || normCand.startsWith(`${normAnc}/`);
}

interface ContextMenuState {
  x: number;
  y: number;
  node: FileNode | null;
}

interface InlineActionState {
  kind: "create-file" | "create-dir" | "rename";
  targetDir: string;
  targetNode?: FileNode;
  value: string;
}

function parentFolderFromPath(rawPath: string, fallback = ""): string {
  const norm = rawPath.replace(/\\/g, "/").replace(/\/+$/, "");
  const parts = norm.split("/").filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2] : fallback;
}

function deriveFallbackArticlesFromTree(root: FileNode): WorkspaceArticleMeta[] {
  const out: WorkspaceArticleMeta[] = [];
  const rootPrefix = root.path.replace(/\\/g, "/").replace(/\/+$/, "");
  const walk = (node: FileNode) => {
    if (!node.isDir) {
      const norm = node.path.replace(/\\/g, "/");
      const relativePath = norm.startsWith(`${rootPrefix}/`)
        ? norm.slice(rootPrefix.length + 1)
        : node.name;
      out.push({
        path: node.path,
        relativePath,
        parentFolder: parentFolderFromPath(node.path, root.name),
        fileName: node.name,
        title: node.name.replace(/\.[^.]+$/, "") || node.name,
        excerpt: "",
        mtimeMs: 0,
      });
      return;
    }
    node.children?.forEach(walk);
  };
  walk(root);
  return out;
}

function deriveFallbackRecentArticles(entries: readonly RecentEntry[]): WorkspaceArticleMeta[] {
  return entries.map((entry) => ({
    path: entry.path,
    relativePath: entry.name,
    parentFolder: parentFolderFromPath(entry.path),
    fileName: entry.name,
    title: entry.name.replace(/\.[^.]+$/, "") || entry.name,
    excerpt: "",
    mtimeMs: entry.lastOpenedMs,
  }));
}

function computeRelativeWorkspacePath(rootPath: string, fullPath: string): string {
  const normRoot = rootPath.replace(/\\/g, "/").replace(/\/+$/, "");
  const normFull = fullPath.replace(/\\/g, "/");
  if (normFull.toLowerCase().startsWith(`${normRoot.toLowerCase()}/`)) {
    return normFull.slice(normRoot.length + 1);
  }
  return normFull;
}

export function FileTree() {
  const tree = useWorkspaceStore((s) => s.tree);
  const rootPath = useWorkspaceStore((s) => s.rootPath);
  const expandedPaths = useWorkspaceStore((s) => s.expandedPaths);
  const setWorkspace = useWorkspaceStore((s) => s.setWorkspace);
  const updateTree = useWorkspaceStore((s) => s.updateTree);
  const toggleExpand = useWorkspaceStore((s) => s.toggleExpand);
  const expandPath = useWorkspaceStore((s) => s.expandPath);
  const collapsePath = useWorkspaceStore((s) => s.collapsePath);

  const fileListViewMode = useSettingsStore((s) => s.fileListViewMode);
  const fileListSort = useSettingsStore((s) => s.fileListSort);
  const fileListSortAsc = useSettingsStore((s) => s.fileListSortAsc);
  const showHiddenFiles = useSettingsStore((s) => s.showHiddenFiles);
  const setFileListViewMode = useSettingsStore((s) => s.setFileListViewMode);
  const setFileListSort = useSettingsStore((s) => s.setFileListSort);
  const toggleFileListSortOrder = useSettingsStore((s) => s.toggleFileListSortOrder);
  const setShowHiddenFiles = useSettingsStore((s) => s.setShowHiddenFiles);

  const recentFiles = useRecentStore((s) => s.files);
  const recentWorkspaces = useRecentStore((s) => s.workspaces);

  const activeFilePath = useEditorStore((s) => s.filePath);
  const showNotice = useEditorStore((s) => s.showNotice);
  const { t, locale } = useI18n();

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const inlineInputRef = useRef<HTMLInputElement | null>(null);
  const hoverExpandTimerRef = useRef<number | null>(null);
  const hoverExpandTargetRef = useRef<string | null>(null);

  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(400);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [inlineAction, setInlineAction] = useState<InlineActionState | null>(null);
  const [draggedPath, setDraggedPath] = useState<string | null>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [articles, setArticles] = useState<WorkspaceArticleMeta[]>([]);
  const [recentArticles, setRecentArticles] = useState<WorkspaceArticleMeta[]>([]);
  const [filterQuery, setFilterQuery] = useState("");
  const [openPopover, setOpenPopover] = useState<"workspace" | "sort" | null>(null);
  const [focusedPath, setFocusedPath] = useState<string | null>(null);
  const [pendingDeleteDir, setPendingDeleteDir] = useState<{
    node: FileNode;
    fallbackFocusPath: string | null;
  } | null>(null);
  const prevShowHiddenRef = useRef(showHiddenFiles);

  const restoreViewportFocus = useCallback(() => {
    viewportRef.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => {
      viewportRef.current?.focus({ preventScroll: true });
    });
  }, []);

  const hasWorkspace = Boolean(tree && rootPath);
  const isArticlesView = !hasWorkspace || fileListViewMode === "articles";
  const isFiltering = filterQuery.trim().length > 0;

  const rows = useMemo(() => {
    if (!tree) return [];
    if (isFiltering) {
      return filterAndFlattenFileTree(tree, filterQuery);
    }
    return flattenFileTree(tree, expandedPaths);
  }, [expandedPaths, filterQuery, isFiltering, tree]);

  const normalizedActive = activeFilePath ? normalizePathForCompare(activeFilePath) : null;

  const clearHoverExpandTimer = useCallback(() => {
    if (hoverExpandTimerRef.current !== null) {
      window.clearTimeout(hoverExpandTimerRef.current);
      hoverExpandTimerRef.current = null;
    }
    hoverExpandTargetRef.current = null;
  }, []);

  useEffect(() => {
    return () => clearHoverExpandTimer();
  }, [clearHoverExpandTimer]);

  const loadWorkspaceArticles = useCallback(async () => {
    if (!rootPath || !tree) {
      setArticles([]);
      return;
    }
    if (!isTauriRuntime()) {
      setArticles(deriveFallbackArticlesFromTree(tree));
      return;
    }
    try {
      const list = await listWorkspaceArticles(rootPath, showHiddenFiles);
      setArticles(list);
    } catch {
      setArticles(deriveFallbackArticlesFromTree(tree));
    }
  }, [rootPath, showHiddenFiles, tree]);

  const loadRecentArticles = useCallback(async () => {
    if (hasWorkspace) return;
    if (!isTauriRuntime()) {
      setRecentArticles(deriveFallbackRecentArticles(recentFiles));
      return;
    }
    try {
      const list = await listRecentFileArticles();
      setRecentArticles(list.length > 0 ? list : deriveFallbackRecentArticles(recentFiles));
    } catch {
      setRecentArticles(deriveFallbackRecentArticles(recentFiles));
    }
  }, [hasWorkspace, recentFiles]);

  useEffect(() => {
    if (hasWorkspace && fileListViewMode === "articles") {
      void loadWorkspaceArticles();
    }
  }, [fileListViewMode, hasWorkspace, loadWorkspaceArticles]);

  useEffect(() => {
    if (!hasWorkspace) {
      void loadRecentArticles();
    }
  }, [hasWorkspace, loadRecentArticles]);

  const sourceArticles = hasWorkspace ? articles : recentArticles;

  const filteredArticles = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    const base = q
      ? sourceArticles.filter(
          (a) =>
            a.title.toLowerCase().includes(q) ||
            a.fileName.toLowerCase().includes(q) ||
            a.excerpt.toLowerCase().includes(q) ||
            a.parentFolder.toLowerCase().includes(q) ||
            a.relativePath.toLowerCase().includes(q),
        )
      : sourceArticles;

    const dir = fileListSortAsc ? 1 : -1;
    return [...base].sort((a, b) => {
      if (fileListSort === "name") {
        const cmp = a.fileName.localeCompare(b.fileName, undefined, { sensitivity: "base" });
        return cmp * dir;
      }
      if (a.mtimeMs !== b.mtimeMs) {
        return (a.mtimeMs - b.mtimeMs) * dir;
      }
      return a.fileName.localeCompare(b.fileName, undefined, { sensitivity: "base" });
    });
  }, [fileListSort, fileListSortAsc, filterQuery, sourceArticles]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    setViewportHeight(el.clientHeight || 400);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const nextHeight = entries[0]?.contentRect.height;
      if (nextHeight && nextHeight > 0) {
        setViewportHeight(nextHeight);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [tree, fileListViewMode, hasWorkspace]);

  useLayoutEffect(() => {
    if (inlineAction) {
      inlineInputRef.current?.focus();
      inlineInputRef.current?.select();
    }
  }, [inlineAction]);

  const anyModalOpen = useAnyModalOpen();

  useEffect(() => {
    if (anyModalOpen) {
      setContextMenu(null);
      setOpenPopover(null);
    }
  }, [anyModalOpen]);

  useEffect(() => {
    if (!contextMenu && !openPopover) return;
    const close = () => {
      setContextMenu(null);
      setOpenPopover(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        close();
      }
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKeyDown, { capture: true });
    };
  }, [contextMenu, openPopover]);

  const handleOpenFolder = async () => {
    setOpenPopover(null);
    if (!isTauriRuntime()) return;
    setErrorMessage(null);
    try {
      const folder = await pickOpenWorkspaceDialog(t("dialog.openFolderTitle"));
      if (!folder) return;
      const scanned = await openWorkspace(folder, showHiddenFiles);
      setWorkspace(scanned);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRefresh = useCallback(
    async (hiddenOverride?: boolean) => {
      if (!rootPath) {
        void loadRecentArticles();
        return;
      }
      const includeHidden = hiddenOverride ?? showHiddenFiles;
      try {
        const updated = await refreshWorkspaceTree(rootPath, includeHidden);
        updateTree(updated);
        setErrorMessage(null);
        if (fileListViewMode === "articles") {
          const list = await listWorkspaceArticles(rootPath, includeHidden);
          setArticles(list);
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : String(err));
      }
    },
    [fileListViewMode, loadRecentArticles, rootPath, showHiddenFiles, updateTree],
  );

  useEffect(() => {
    if (prevShowHiddenRef.current === showHiddenFiles) return;
    prevShowHiddenRef.current = showHiddenFiles;
    if (rootPath && isTauriRuntime()) {
      void handleRefresh(showHiddenFiles);
    }
  }, [handleRefresh, rootPath, showHiddenFiles]);

  const openPathFromSidebar = async (targetPath: string) => {
    if (normalizedActive === normalizePathForCompare(targetPath)) {
      return;
    }
    const existingTab = useEditorStore.getState().findTabByPath(targetPath);
    if (existingTab) {
      useEditorStore.getState().switchTab(existingTab.id);
      return;
    }
    if (!hasWorkspace) {
      await openRecentFileWithGuard(targetPath, t);
      return;
    }
    if (!useSettingsStore.getState().openFilesInNewTab) {
      const ok = await confirmDiscardIfDirty(t);
      if (!ok) return;
    }
    await openDocumentFromPath(targetPath);
  };

  const handleSelectFile = async (node: FileNode) => {
    if (node.isDir) {
      toggleExpand(node.path);
      return;
    }
    await openPathFromSidebar(node.path);
  };

  const startCreate = (kind: "create-file" | "create-dir", targetDir: string) => {
    setContextMenu(null);
    setOpenPopover(null);
    expandPath(targetDir);
    setInlineAction({
      kind,
      targetDir,
      value: kind === "create-file" ? "untitled.md" : "new-folder",
    });
  };

  const startRename = (node: FileNode) => {
    setContextMenu(null);
    setInlineAction({
      kind: "rename",
      targetDir: node.path,
      targetNode: node,
      value: node.name,
    });
  };

  const submitInlineAction = async () => {
    if (!inlineAction || !rootPath) {
      setInlineAction(null);
      restoreViewportFocus();
      return;
    }
    const trimmed = inlineAction.value.trim();
    if (!trimmed) {
      setInlineAction(null);
      restoreViewportFocus();
      return;
    }

    setErrorMessage(null);
    try {
      if (inlineAction.kind === "create-file") {
        const created = await createWorkspaceFile(inlineAction.targetDir, trimmed);
        await handleRefresh();
        if (!useSettingsStore.getState().openFilesInNewTab) {
          const ok = await confirmDiscardIfDirty(t);
          if (!ok) return;
        }
        await openDocumentFromPath(created.path);
      } else if (inlineAction.kind === "create-dir") {
        const created = await createWorkspaceDir(inlineAction.targetDir, trimmed);
        expandPath(created.path);
        await handleRefresh();
      } else if (inlineAction.kind === "rename" && inlineAction.targetNode) {
        const oldPath = inlineAction.targetNode.path;
        const renamed = await renameWorkspaceEntry(oldPath, trimmed);
        setFocusedPath(renamed.path);
        await handleRefresh();
        if (renamed.isDir) {
          const reboundPaths = useEditorStore.getState().rebindTabsUnderDir(oldPath, renamed.path);
          reboundPaths.forEach((p) => void syncActiveTabWatchAndCheckConflict(p));
        } else if (useEditorStore.getState().findTabByPath(oldPath)) {
          useEditorStore.getState().rebindTabPath(oldPath, renamed.path, renamed.name);
          void syncActiveTabWatchAndCheckConflict(renamed.path);
        }
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setInlineAction(null);
      restoreViewportFocus();
    }
  };

  const handleDelete = async (node: FileNode) => {
    setContextMenu(null);
    setErrorMessage(null);
    try {
      await deleteWorkspaceEntry(node.path);
      useEditorStore.getState().detachDeletedPath(node.path);
      syncOpenTabWatchers();
      await handleRefresh();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDropOnFolder = async (targetDir: string) => {
    clearHoverExpandTimer();
    const source = draggedPath;
    setDraggedPath(null);
    setDropTargetPath(null);
    if (!source || normalizePathForCompare(source) === normalizePathForCompare(targetDir)) {
      return;
    }
    setErrorMessage(null);
    try {
      const moved = await moveWorkspaceEntry(source, targetDir);
      expandPath(targetDir);
      await handleRefresh();
      if (moved.isDir) {
        const reboundPaths = useEditorStore.getState().rebindTabsUnderDir(source, moved.path);
        reboundPaths.forEach((p) => void syncActiveTabWatchAndCheckConflict(p));
      } else if (useEditorStore.getState().findTabByPath(source)) {
        useEditorStore.getState().rebindTabPath(source, moved.path, moved.name);
        void syncActiveTabWatchAndCheckConflict(moved.path);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCopyRelativePath = (node: FileNode) => {
    setContextMenu(null);
    if (!rootPath) return;
    const rel = computeRelativeWorkspacePath(rootPath, node.path);
    void navigator.clipboard?.writeText(rel).then(() => {
      showNotice({ kind: "info", text: `${t("tree.copiedRelativePath")}: ${rel}` });
    });
  };

  const handleSortChoice = (sortKey: "mtime" | "name") => {
    if (fileListSort === sortKey) {
      void toggleFileListSortOrder();
    } else {
      void setFileListSort(sortKey);
    }
    setOpenPopover(null);
  };

  // Empty state ONLY when neither a workspace folder nor any recent files exist.
  const showEmptyWorkspaceLanding = !hasWorkspace && recentArticles.length === 0;

  const activeRowHeight = isArticlesView ? ARTICLE_ROW_HEIGHT : ROW_HEIGHT;
  const activeItemCount = isArticlesView ? filteredArticles.length : rows.length;
  const totalHeight = activeItemCount * activeRowHeight;
  const startIndex = Math.max(0, Math.floor(scrollTop / activeRowHeight) - OVERSCAN);
  const visibleCount = Math.ceil(viewportHeight / activeRowHeight) + OVERSCAN * 2;
  const endIndex = Math.min(activeItemCount, startIndex + visibleCount);
  const visibleRows = isArticlesView ? [] : rows.slice(startIndex, endIndex);
  const visibleArticles = isArticlesView ? filteredArticles.slice(startIndex, endIndex) : [];

  const scrollRowIndexIntoView = useCallback(
    (index: number) => {
      const viewport = viewportRef.current;
      if (!viewport || index < 0) return;
      const rowTop = index * activeRowHeight;
      const rowBottom = rowTop + activeRowHeight;
      const currentTop = viewport.scrollTop;
      const currentHeight = viewport.clientHeight || viewportHeight;
      if (rowTop < currentTop) {
        viewport.scrollTop = rowTop;
        setScrollTop(rowTop);
      } else if (rowBottom > currentTop + currentHeight) {
        const nextTop = Math.max(0, rowBottom - currentHeight);
        viewport.scrollTop = nextTop;
        setScrollTop(nextTop);
      }
    },
    [activeRowHeight, viewportHeight],
  );

  const handleTreeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (pendingDeleteDir) {
      if (event.key === "Escape") {
        event.preventDefault();
        setPendingDeleteDir(null);
        restoreViewportFocus();
      }
      return;
    }
    if (inlineAction || event.nativeEvent.isComposing) return;
    if (
      event.target instanceof HTMLElement &&
      (event.target.tagName === "INPUT" || event.target.tagName === "TEXTAREA")
    ) {
      return;
    }

    const total = isArticlesView ? filteredArticles.length : rows.length;
    if (total === 0) return;

    const getItemPath = (idx: number) =>
      isArticlesView ? filteredArticles[idx]?.path : rows[idx]?.node.path;

    let currentIdx = focusedPath
      ? isArticlesView
        ? filteredArticles.findIndex((a) => a.path === focusedPath)
        : rows.findIndex((r) => r.node.path === focusedPath)
      : -1;

    if (currentIdx === -1 && normalizedActive) {
      currentIdx = isArticlesView
        ? filteredArticles.findIndex((a) => normalizePathForCompare(a.path) === normalizedActive)
        : rows.findIndex((r) => normalizePathForCompare(r.node.path) === normalizedActive);
    }

    const moveFocusTo = (nextIdx: number) => {
      const clamped = Math.max(0, Math.min(total - 1, nextIdx));
      const nextPath = getItemPath(clamped);
      if (nextPath) {
        setFocusedPath(nextPath);
        scrollRowIndexIntoView(clamped);
      }
    };

    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveFocusTo(currentIdx === -1 ? 0 : currentIdx + 1);
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      moveFocusTo(currentIdx === -1 ? total - 1 : currentIdx - 1);
      return;
    }

    if (event.key === "Home") {
      event.preventDefault();
      moveFocusTo(0);
      return;
    }

    if (event.key === "End") {
      event.preventDefault();
      moveFocusTo(total - 1);
      return;
    }

    const effectiveIdx = currentIdx === -1 ? 0 : currentIdx;

    if (!isArticlesView) {
      const row = rows[effectiveIdx];
      if (!row) return;

      if (event.key === "ArrowRight") {
        event.preventDefault();
        if (row.node.isDir) {
          if (!row.isExpanded) {
            expandPath(row.node.path);
          } else if (rows[effectiveIdx + 1] && rows[effectiveIdx + 1].depth > row.depth) {
            moveFocusTo(effectiveIdx + 1);
          }
        }
        return;
      }

      if (event.key === "ArrowLeft") {
        event.preventDefault();
        if (row.node.isDir && row.isExpanded) {
          collapsePath(row.node.path);
        } else if (row.parentPath) {
          const parentIdx = rows.findIndex((r) => r.node.path === row.parentPath);
          if (parentIdx !== -1) {
            moveFocusTo(parentIdx);
          }
        }
        return;
      }

      if (event.key === "Enter") {
        event.preventDefault();
        setFocusedPath(row.node.path);
        void handleSelectFile(row.node);
        return;
      }

      if (event.key === "F2" && hasWorkspace) {
        event.preventDefault();
        startRename(row.node);
        return;
      }

      if (event.key === "Delete" && hasWorkspace) {
        event.preventDefault();
        const fallbackNext =
          rows[effectiveIdx + 1]?.node.path ?? rows[effectiveIdx - 1]?.node.path ?? null;
        if (row.node.isDir) {
          setPendingDeleteDir({ node: row.node, fallbackFocusPath: fallbackNext });
          return;
        }
        setFocusedPath(fallbackNext);
        void handleDelete(row.node);
        return;
      }
      return;
    }

    const article = filteredArticles[effectiveIdx];
    if (!article) return;

    if (event.key === "Enter") {
      event.preventDefault();
      setFocusedPath(article.path);
      void openPathFromSidebar(article.path);
      return;
    }

    if (event.key === "F2" && hasWorkspace) {
      event.preventDefault();
      startRename({ path: article.path, name: article.fileName, isDir: false });
      return;
    }

    if (event.key === "Delete" && hasWorkspace) {
      event.preventDefault();
      const fallbackNext =
        filteredArticles[effectiveIdx + 1]?.path ??
        filteredArticles[effectiveIdx - 1]?.path ??
        null;
      setFocusedPath(fallbackNext);
      void handleDelete({ path: article.path, name: article.fileName, isDir: false });
    }
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {/* Quiet recessed top filter slot shared by Articles List and File Tree */}
      {!showEmptyWorkspaceLanding && (
        <div className="flex shrink-0 items-center px-2 pt-2 pb-1">
          <div
            className="flex h-7 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-transparent px-2 transition-colors focus-within:border-[var(--taut-border)] focus-within:bg-[var(--taut-bg)]"
            style={{
              backgroundColor: "color-mix(in srgb, var(--taut-text) 4.5%, transparent)",
            }}
          >
            <Search
              className="h-3 w-3 shrink-0 opacity-45"
              style={{ color: "var(--taut-text-muted)" }}
            />
            <input
              type="text"
              data-testid="file-filter-input"
              value={filterQuery}
              onChange={(e) => {
                setFilterQuery(e.target.value);
                setScrollTop(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape" && filterQuery) {
                  e.preventDefault();
                  setFilterQuery("");
                }
              }}
              placeholder={t("tree.filterPlaceholder")}
              aria-label={t("tree.filterPlaceholder")}
              style={{ color: "var(--taut-text)" }}
              className="min-w-0 flex-1 bg-transparent text-[11.5px] outline-none placeholder:opacity-50"
            />
            {isFiltering && (
              <button
                type="button"
                aria-label={t("outline.clearSearch")}
                onClick={() => setFilterQuery("")}
                style={{ color: "var(--taut-text-muted)" }}
                className="taut-hover flex h-4 w-4 shrink-0 items-center justify-center rounded"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {errorMessage && (
        <div
          className="border-b bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-600 dark:text-red-400"
          style={{ borderColor: "var(--taut-border)" }}
        >
          {errorMessage}
        </div>
      )}

      {/* Keyboard directory-delete safety confirmation banner */}
      {pendingDeleteDir && (
        <div
          role="alertdialog"
          aria-label={t("tree.moveToTrash")}
          data-testid="tree-delete-dir-confirm"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              setPendingDeleteDir(null);
              restoreViewportFocus();
            }
          }}
          className="border-b px-2.5 py-2 text-[11px]"
          style={{
            backgroundColor: "color-mix(in srgb, #ef4444 8%, var(--taut-bg))",
            borderColor: "color-mix(in srgb, #ef4444 35%, var(--taut-border))",
            color: "var(--taut-text)",
          }}
        >
          <p className="leading-snug">
            {t("tree.confirmDeleteDir", { name: pendingDeleteDir.node.name })}
          </p>
          <div className="mt-1.5 flex items-center justify-end gap-1.5">
            <button
              type="button"
              data-testid="tree-delete-dir-cancel-btn"
              onClick={() => {
                setPendingDeleteDir(null);
                restoreViewportFocus();
              }}
              style={{ borderColor: "var(--taut-border)", color: "var(--taut-text-muted)" }}
              className="taut-hover h-6 rounded border px-2 text-[11px]"
            >
              {t("dialog.cancel")}
            </button>
            <button
              type="button"
              data-testid="tree-delete-dir-confirm-btn"
              onClick={() => {
                const target = pendingDeleteDir;
                setPendingDeleteDir(null);
                setFocusedPath(target.fallbackFocusPath);
                void handleDelete(target.node).finally(() => restoreViewportFocus());
              }}
              className="h-6 rounded bg-red-600 px-2 text-[11px] font-medium text-white transition-colors hover:bg-red-700"
            >
              {t("tree.moveToTrash")}
            </button>
          </div>
        </div>
      )}

      {/* Inline create / rename input bar */}
      {inlineAction && (
        <div
          className="border-b px-2 py-1.5"
          style={{
            backgroundColor: "var(--taut-bg)",
            borderColor: "var(--taut-border)",
          }}
        >
          <div className="mb-1 text-[10px] font-medium opacity-70">
            {inlineAction.kind === "create-file"
              ? t("tree.newFile")
              : inlineAction.kind === "create-dir"
                ? t("tree.newFolder")
                : t("tree.rename")}
          </div>
          <input
            ref={inlineInputRef}
            type="text"
            value={inlineAction.value}
            onChange={(e) => setInlineAction({ ...inlineAction, value: e.target.value })}
            onBlur={(e) => {
              const related = e.relatedTarget as HTMLElement | null;
              setInlineAction(null);
              if (!related) {
                restoreViewportFocus();
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitInlineAction();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setInlineAction(null);
                restoreViewportFocus();
              }
            }}
            className="h-7 w-full rounded border px-2 text-xs outline-none"
            style={{
              backgroundColor: "var(--taut-bg)",
              borderColor: "var(--taut-accent)",
              color: "var(--taut-text)",
            }}
          />
        </div>
      )}

      {/* Explicit root drop target hint while dragging in tree view */}
      {hasWorkspace && rootPath && !isArticlesView && draggedPath && (
        <div
          data-testid="tree-root-dropzone"
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            clearHoverExpandTimer();
            setDropTargetPath(rootPath);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void handleDropOnFolder(rootPath);
          }}
          style={{
            borderColor: dropTargetPath === rootPath ? "var(--taut-accent)" : "var(--taut-border)",
            backgroundColor:
              dropTargetPath === rootPath
                ? "color-mix(in srgb, var(--taut-accent) 12%, transparent)"
                : "transparent",
            color: dropTargetPath === rootPath ? "var(--taut-accent)" : "var(--taut-text-muted)",
          }}
          className="mx-2 mt-1.5 rounded border border-dashed px-2 py-1 text-center text-[10.5px] transition-colors"
        >
          {t("tree.dropToRootHint")}
        </div>
      )}

      {/* Main content area */}
      {showEmptyWorkspaceLanding ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-5 text-center">
          <FolderOpen className="h-8 w-8 opacity-35" />
          <p className="text-xs leading-relaxed opacity-75">{t("sidebar.noWorkspaceHint")}</p>
          <button
            type="button"
            onClick={() => void handleOpenFolder()}
            className="rounded-md border px-3 py-1.5 text-xs font-medium transition-colors taut-hover"
            style={{
              borderColor: "var(--taut-border)",
              color: "var(--taut-text)",
            }}
          >
            {t("sidebar.openFolder")}
          </button>
        </div>
      ) : (
        <div
          ref={viewportRef}
          tabIndex={0}
          role={isArticlesView ? "listbox" : "tree"}
          aria-label={t("sidebar.tabFiles")}
          data-testid="file-tree-viewport"
          onKeyDown={handleTreeKeyDown}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          onContextMenu={(e) => {
            if (!hasWorkspace || isArticlesView) return;
            e.preventDefault();
            setContextMenu({ x: e.clientX, y: e.clientY, node: null });
          }}
          onDragOver={(e) => {
            if (!hasWorkspace || !rootPath || !draggedPath || isArticlesView) return;
            if (e.target !== e.currentTarget) return;
            e.preventDefault();
            clearHoverExpandTimer();
            setDropTargetPath(rootPath);
          }}
          onDrop={(e) => {
            if (!hasWorkspace || !rootPath || isArticlesView) return;
            if (e.target !== e.currentTarget) return;
            e.preventDefault();
            void handleDropOnFolder(rootPath);
          }}
          className={`relative min-h-0 flex-1 overflow-y-auto outline-none ${isArticlesView ? "" : "py-1"}`}
        >
          {activeItemCount === 0 ? (
            <div className="px-3 py-6 text-center text-xs opacity-60">
              {isFiltering ? t("tree.noMatches") : t("tree.emptyFolder")}
            </div>
          ) : isArticlesView ? (
            <div style={{ height: totalHeight, position: "relative" }}>
              {visibleArticles.map((article, idx) => {
                const absoluteIndex = startIndex + idx;
                const isSelected = normalizedActive === normalizePathForCompare(article.path);
                const isFocused = focusedPath === article.path;
                const dateLabel = formatRelativeArticleDate(article.mtimeMs, locale);
                const { stem, ext } = splitFileNameAndExtension(article.fileName);

                return (
                  <button
                    key={article.path}
                    type="button"
                    role="option"
                    aria-selected={isSelected || isFocused}
                    data-tree-focused={isFocused ? "true" : undefined}
                    data-article-card={article.relativePath}
                    onClick={() => {
                      setFocusedPath(article.path);
                      viewportRef.current?.focus({ preventScroll: true });
                      void openPathFromSidebar(article.path);
                    }}
                    onContextMenu={(e) => {
                      if (!hasWorkspace) return;
                      e.preventDefault();
                      setFocusedPath(article.path);
                      setContextMenu({
                        x: e.clientX,
                        y: e.clientY,
                        node: { path: article.path, name: article.fileName, isDir: false },
                      });
                    }}
                    style={{
                      position: "absolute",
                      top: absoluteIndex * ARTICLE_ROW_HEIGHT,
                      left: 0,
                      right: 0,
                      height: ARTICLE_ROW_HEIGHT,
                      borderColor: "color-mix(in srgb, var(--taut-border) 62%, transparent)",
                      backgroundColor: isSelected
                        ? "color-mix(in srgb, var(--taut-text) 8%, transparent)"
                        : undefined,
                      outline: isFocused
                        ? "1.5px solid color-mix(in srgb, var(--taut-accent) 60%, transparent)"
                        : undefined,
                      outlineOffset: isFocused ? "-1.5px" : undefined,
                    }}
                    className="flex flex-col justify-start border-b px-3.5 py-2 text-left transition-colors taut-hover"
                  >
                    {/* Row 1: muted parent folder left + smart relative date right */}
                    <div
                      className="flex items-center justify-between gap-2 text-[10.5px] leading-tight"
                      style={{ color: "var(--taut-text-muted)" }}
                    >
                      <span className="truncate opacity-75">
                        {article.parentFolder || tree?.name || ""}
                      </span>
                      {dateLabel && (
                        <span className="shrink-0 opacity-75" title={dateLabel}>
                          {dateLabel}
                        </span>
                      )}
                    </div>

                    {/* Row 2: bold filename stem + muted extension */}
                    <div
                      className="mt-0.5 truncate text-[12.5px] leading-snug"
                      title={article.fileName}
                    >
                      <span className="font-semibold" style={{ color: "var(--taut-text)" }}>
                        {stem || article.title}
                      </span>
                      {ext && (
                        <span
                          className="font-normal opacity-45"
                          style={{ color: "var(--taut-text-muted)" }}
                        >
                          {ext}
                        </span>
                      )}
                    </div>

                    {/* Row 3: crisp 2-line excerpt */}
                    <p
                      className="mt-0.5 line-clamp-2 text-[11px] leading-[1.35] opacity-75"
                      style={{ color: "var(--taut-text-muted)" }}
                    >
                      {article.excerpt || t("tree.noExcerpt")}
                    </p>
                  </button>
                );
              })}
            </div>
          ) : (
            <div style={{ height: totalHeight, position: "relative" }}>
              {visibleRows.map((row, idx) => {
                const absoluteIndex = startIndex + idx;
                const isSelected =
                  !row.node.isDir && normalizedActive === normalizePathForCompare(row.node.path);
                const isFocused = focusedPath === row.node.path;
                const isDropHighlight =
                  row.node.isDir &&
                  dropTargetPath === row.node.path &&
                  draggedPath !== row.node.path;

                return (
                  <div
                    key={row.node.path}
                    role="treeitem"
                    aria-selected={isSelected || isFocused}
                    aria-expanded={row.node.isDir ? row.isExpanded : undefined}
                    data-tree-path={row.node.path}
                    data-tree-focused={isFocused ? "true" : undefined}
                    draggable={!isFiltering}
                    onDragStart={(e) => {
                      if (isFiltering) return;
                      e.stopPropagation();
                      setDraggedPath(row.node.path);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragEnd={() => {
                      clearHoverExpandTimer();
                      setDraggedPath(null);
                      setDropTargetPath(null);
                    }}
                    onDragOver={(e) => {
                      if (!draggedPath) return;
                      e.stopPropagation();
                      if (!row.node.isDir || isSameOrDescendantPath(row.node.path, draggedPath)) {
                        clearHoverExpandTimer();
                        setDropTargetPath(null);
                        return;
                      }
                      e.preventDefault();
                      setDropTargetPath(row.node.path);
                      if (!row.isExpanded && hoverExpandTargetRef.current !== row.node.path) {
                        clearHoverExpandTimer();
                        hoverExpandTargetRef.current = row.node.path;
                        hoverExpandTimerRef.current = window.setTimeout(() => {
                          expandPath(row.node.path);
                          hoverExpandTimerRef.current = null;
                        }, DRAG_AUTO_EXPAND_MS);
                      }
                    }}
                    onDrop={(e) => {
                      e.stopPropagation();
                      clearHoverExpandTimer();
                      if (
                        !draggedPath ||
                        !row.node.isDir ||
                        isSameOrDescendantPath(row.node.path, draggedPath)
                      ) {
                        setDraggedPath(null);
                        setDropTargetPath(null);
                        return;
                      }
                      e.preventDefault();
                      void handleDropOnFolder(row.node.path);
                    }}
                    onClick={() => {
                      setFocusedPath(row.node.path);
                      viewportRef.current?.focus();
                      void handleSelectFile(row.node);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setFocusedPath(row.node.path);
                      setContextMenu({ x: e.clientX, y: e.clientY, node: row.node });
                    }}
                    style={{
                      position: "absolute",
                      top: absoluteIndex * ROW_HEIGHT,
                      left: 0,
                      right: 0,
                      height: ROW_HEIGHT,
                      paddingLeft: 8 + row.depth * 14,
                      paddingRight: 8,
                      color: "var(--taut-text)",
                      backgroundColor: isSelected
                        ? "color-mix(in srgb, var(--taut-text) 7.5%, transparent)"
                        : isDropHighlight
                          ? "color-mix(in srgb, var(--taut-accent) 14%, transparent)"
                          : isFocused
                            ? "color-mix(in srgb, var(--taut-text) 5%, transparent)"
                            : undefined,
                      outline: isDropHighlight
                        ? "1px solid var(--taut-accent)"
                        : isFocused
                          ? "1px solid color-mix(in srgb, var(--taut-border) 85%, transparent)"
                          : undefined,
                      outlineOffset: isDropHighlight ? "-1px" : isFocused ? "-1px" : undefined,
                    }}
                    className={`flex cursor-pointer select-none items-center gap-1.5 text-xs transition-colors ${
                      isSelected
                        ? "font-medium opacity-100"
                        : "opacity-80 taut-hover hover:opacity-100"
                    }`}
                  >
                    {row.node.isDir ? (
                      <>
                        {row.isExpanded ? (
                          <ChevronDown className="h-3 w-3 shrink-0 opacity-60" />
                        ) : (
                          <ChevronRight className="h-3 w-3 shrink-0 opacity-60" />
                        )}
                        <Folder className="h-3.5 w-3.5 shrink-0 opacity-70" />
                      </>
                    ) : (
                      <>
                        <span className="w-3 shrink-0" />
                        <FileText className="h-3.5 w-3.5 shrink-0 opacity-65" />
                      </>
                    )}
                    <span className="truncate" title={row.node.name}>
                      {row.node.name}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Compact bottom footer bar: workspace switcher + view/sort/file controls */}
      <div
        className="relative flex h-8 shrink-0 items-center justify-between border-t px-2"
        style={{
          borderColor: "color-mix(in srgb, var(--taut-border) 38%, transparent)",
          backgroundColor: "var(--taut-bg-subtle)",
        }}
      >
        {/* Left: Workspace / Recent Files switcher */}
        <button
          type="button"
          data-testid="sidebar-workspace-menu"
          title={rootPath || t("sidebar.switchWorkspace")}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => setOpenPopover((prev) => (prev === "workspace" ? null : "workspace"))}
          style={{ color: "var(--taut-text)" }}
          className="flex h-6 min-w-0 max-w-[55%] items-center gap-1 rounded px-1.5 text-[11px] font-medium taut-hover"
        >
          <span className="truncate">{tree?.name ?? t("sidebar.recentFiles")}</span>
          <ChevronUp className="h-3 w-3 shrink-0 opacity-55" />
        </button>

        {/* Right: compact view / sort / CRUD icons */}
        <div className="flex shrink-0 items-center gap-0.5">
          {hasWorkspace && (
            <button
              type="button"
              data-testid="file-view-toggle"
              title={isArticlesView ? t("tree.viewTree") : t("tree.viewArticles")}
              aria-label={isArticlesView ? t("tree.viewTree") : t("tree.viewArticles")}
              onClick={() => {
                setScrollTop(0);
                void setFileListViewMode(isArticlesView ? "tree" : "articles");
              }}
              style={{
                color: isArticlesView ? "var(--taut-accent)" : "var(--taut-text-muted)",
              }}
              className="flex h-6 w-6 items-center justify-center rounded taut-hover"
            >
              {isArticlesView ? (
                <FolderTree className="h-3.5 w-3.5" />
              ) : (
                <LayoutList className="h-3.5 w-3.5" />
              )}
            </button>
          )}

          {isArticlesView && !showEmptyWorkspaceLanding && (
            <button
              type="button"
              data-testid="article-sort-toggle"
              title={t("tree.sortMenu")}
              aria-label={t("tree.sortMenu")}
              aria-expanded={openPopover === "sort"}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={() => setOpenPopover((prev) => (prev === "sort" ? null : "sort"))}
              style={{
                color: openPopover === "sort" ? "var(--taut-accent)" : "var(--taut-text-muted)",
              }}
              className="flex h-6 w-6 items-center justify-center rounded taut-hover"
            >
              <ArrowUpDown className="h-3.5 w-3.5" />
            </button>
          )}

          {hasWorkspace && rootPath && (
            <>
              <button
                type="button"
                title={t("tree.newFile")}
                aria-label={t("tree.newFile")}
                onClick={() => startCreate("create-file", rootPath)}
                style={{ color: "var(--taut-text-muted)" }}
                className="flex h-6 w-6 items-center justify-center rounded taut-hover"
              >
                <FilePlus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title={t("tree.newFolder")}
                aria-label={t("tree.newFolder")}
                onClick={() => startCreate("create-dir", rootPath)}
                style={{ color: "var(--taut-text-muted)" }}
                className="flex h-6 w-6 items-center justify-center rounded taut-hover"
              >
                <FolderPlus className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            title={t("tree.refresh")}
            aria-label={t("tree.refresh")}
            onClick={() => void handleRefresh()}
            style={{ color: "var(--taut-text-muted)" }}
            className="flex h-6 w-6 items-center justify-center rounded taut-hover"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
        </div>

        {/* Upward workspace switcher popover */}
        {openPopover === "workspace" && (
          <div
            role="menu"
            data-testid="workspace-switcher-popover"
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              backgroundColor: "var(--taut-bg)",
              borderColor: "var(--taut-border)",
              color: "var(--taut-text)",
              boxShadow: "var(--taut-shadow-popover)",
            }}
            className="taut-animate-popover absolute right-2 bottom-10 left-2 z-40 rounded-lg border py-1 text-xs"
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => void handleOpenFolder()}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left taut-hover"
            >
              <FolderOpen className="h-3.5 w-3.5 opacity-70" />
              <span>{t("sidebar.openFolder")}</span>
            </button>
            {hasWorkspace && rootPath && (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenPopover(null);
                    void revealInExplorer(rootPath);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left taut-hover"
                >
                  <ExternalLink className="h-3.5 w-3.5 opacity-70" />
                  <span>{t("tree.revealInExplorer")}</span>
                </button>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={showHiddenFiles}
                  data-testid="toggle-hidden-files"
                  onClick={() => {
                    const next = !showHiddenFiles;
                    setOpenPopover(null);
                    void setShowHiddenFiles(next);
                  }}
                  className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left taut-hover"
                >
                  <span className="flex items-center gap-2 truncate">
                    {showHiddenFiles ? (
                      <Eye className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    ) : (
                      <EyeOff className="h-3.5 w-3.5 shrink-0 opacity-65" />
                    )}
                    <span className="truncate">{t("tree.showHiddenFiles")}</span>
                  </span>
                  {showHiddenFiles && (
                    <span
                      className="shrink-0 text-[11px] font-semibold"
                      style={{ color: "var(--taut-accent)" }}
                    >
                      ✓
                    </span>
                  )}
                </button>
              </>
            )}
            {recentWorkspaces.length > 0 && (
              <>
                <div className="my-1 border-t" style={{ borderColor: "var(--taut-border)" }} />
                <div
                  className="px-3 py-1 text-[10px] font-medium opacity-60"
                  style={{ color: "var(--taut-text-muted)" }}
                >
                  {t("sidebar.recentWorkspaces")}
                </div>
                {recentWorkspaces.slice(0, 6).map((ws) => {
                  const isCurrent =
                    rootPath &&
                    normalizePathForCompare(ws.path) === normalizePathForCompare(rootPath);
                  return (
                    <button
                      key={ws.path}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setOpenPopover(null);
                        void openRecentWorkspace(ws.path);
                      }}
                      title={ws.path}
                      style={{ color: isCurrent ? "var(--taut-accent)" : "var(--taut-text)" }}
                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left taut-hover"
                    >
                      <Folder className="h-3.5 w-3.5 shrink-0 opacity-65" />
                      <span className="truncate">{ws.name}</span>
                    </button>
                  );
                })}
              </>
            )}
          </div>
        )}

        {/* Upward sort options popover (Modified / Name + Asc/Desc flip) */}
        {openPopover === "sort" && (
          <div
            role="menu"
            data-testid="article-sort-popover"
            onMouseDown={(e) => e.stopPropagation()}
            style={{
              backgroundColor: "var(--taut-bg)",
              borderColor: "var(--taut-border)",
              color: "var(--taut-text)",
              boxShadow: "var(--taut-shadow-popover)",
            }}
            className="taut-animate-popover absolute right-2 bottom-10 z-40 w-44 rounded-lg border py-1 text-xs"
          >
            {(
              [
                { id: "mtime", label: t("tree.sortByModified") },
                { id: "name", label: t("tree.sortByName") },
              ] as const
            ).map((opt) => {
              const active = fileListSort === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => handleSortChoice(opt.id)}
                  style={{ color: active ? "var(--taut-accent)" : "var(--taut-text)" }}
                  className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left taut-hover"
                >
                  <span>{opt.label}</span>
                  {active && (
                    <span className="flex items-center gap-0.5 text-[10.5px] opacity-85">
                      {fileListSortAsc ? (
                        <ArrowUp className="h-3 w-3" />
                      ) : (
                        <ArrowDown className="h-3 w-3" />
                      )}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Right-click context menu */}
      {contextMenu && rootPath && (
        <div
          role="menu"
          onMouseDown={(e) => e.stopPropagation()}
          style={{
            position: "fixed",
            left: Math.max(8, Math.min(contextMenu.x, window.innerWidth - 204)),
            top: Math.max(8, Math.min(contextMenu.y, window.innerHeight - 250)),
            backgroundColor: "var(--taut-bg)",
            borderColor: "var(--taut-border)",
            color: "var(--taut-text)",
            boxShadow: "var(--taut-shadow-popover)",
          }}
          className="taut-animate-popover z-50 w-48 rounded-md border py-1 text-xs"
        >
          {(contextMenu.node === null || contextMenu.node.isDir) && (
            <>
              <button
                type="button"
                onClick={() => startCreate("create-file", contextMenu.node?.path ?? rootPath)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left taut-hover"
              >
                <FilePlus className="h-3.5 w-3.5 opacity-70" />
                <span>{t("tree.newFile")}</span>
              </button>
              <button
                type="button"
                onClick={() => startCreate("create-dir", contextMenu.node?.path ?? rootPath)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left taut-hover"
              >
                <FolderPlus className="h-3.5 w-3.5 opacity-70" />
                <span>{t("tree.newFolder")}</span>
              </button>
              {contextMenu.node && (
                <div className="my-1 border-t" style={{ borderColor: "var(--taut-border)" }} />
              )}
            </>
          )}

          {contextMenu.node && !contextMenu.node.isDir && (
            <button
              type="button"
              onClick={() => {
                const path = contextMenu.node?.path;
                setContextMenu(null);
                if (path) void openNewWindow(path);
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left taut-hover"
            >
              <ExternalLink className="h-3.5 w-3.5 opacity-70" />
              <span>{t("tree.openInNewWindow")}</span>
            </button>
          )}

          {contextMenu.node && (
            <>
              <button
                type="button"
                onClick={() => handleCopyRelativePath(contextMenu.node!)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left taut-hover"
              >
                <Copy className="h-3.5 w-3.5 opacity-70" />
                <span>{t("tree.copyRelativePath")}</span>
              </button>
              <button
                type="button"
                onClick={() => startRename(contextMenu.node!)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left taut-hover"
              >
                <Pencil className="h-3.5 w-3.5 opacity-70" />
                <span>{t("tree.rename")}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = contextMenu.node?.path;
                  setContextMenu(null);
                  if (target) void revealInExplorer(target);
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left taut-hover"
              >
                <FolderOpen className="h-3.5 w-3.5 opacity-70" />
                <span>{t("tree.revealInExplorer")}</span>
              </button>
              <div className="my-1 border-t" style={{ borderColor: "var(--taut-border)" }} />
              <button
                type="button"
                onClick={() => void handleDelete(contextMenu.node!)}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-red-600 hover:bg-red-500/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t("tree.moveToTrash")}</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
