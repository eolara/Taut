import {
  ArrowDownAZ,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderTree,
  LayoutList,
  Pencil,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/i18n/useI18n";
import {
  confirmDiscardIfDirty,
  openDocumentFromPath,
  syncActiveTabWatchAndCheckConflict,
  syncOpenTabWatchers,
} from "@/services/document-actions";
import {
  createWorkspaceDir,
  createWorkspaceFile,
  deleteWorkspaceEntry,
  isTauriRuntime,
  listWorkspaceArticles,
  moveWorkspaceEntry,
  openNewWindow,
  openWorkspace,
  pickOpenWorkspaceDialog,
  refreshWorkspaceTree,
  renameWorkspaceEntry,
  revealInExplorer,
  type FileNode,
  type WorkspaceArticleMeta,
} from "@/services/tauri-api";
import { useEditorStore } from "@/stores/editorStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import { flattenFileTree, normalizePathForCompare } from "@/utils/file-tree";

const ROW_HEIGHT = 28;
const ARTICLE_ROW_HEIGHT = 68;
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

function formatShortArticleDate(mtimeMs: number, locale: string): string {
  if (!mtimeMs || mtimeMs <= 0) return "";
  try {
    const d = new Date(mtimeMs);
    const now = new Date();
    const sameYear = d.getFullYear() === now.getFullYear();
    return new Intl.DateTimeFormat(locale === "zh-CN" ? "zh-CN" : "en-US", {
      ...(sameYear ? {} : { year: "2-digit" }),
      month: "short",
      day: "numeric",
    }).format(d);
  } catch {
    return "";
  }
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

  const fileListViewMode = useSettingsStore((s) => s.fileListViewMode);
  const fileListSort = useSettingsStore((s) => s.fileListSort);
  const setFileListViewMode = useSettingsStore((s) => s.setFileListViewMode);
  const setFileListSort = useSettingsStore((s) => s.setFileListSort);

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
  const [articleFilter, setArticleFilter] = useState("");

  const rows = useMemo(() => flattenFileTree(tree, expandedPaths), [tree, expandedPaths]);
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

  const loadArticles = useCallback(async () => {
    if (!rootPath || !tree) {
      setArticles([]);
      return;
    }
    if (!isTauriRuntime()) {
      setArticles(deriveFallbackArticlesFromTree(tree));
      return;
    }
    try {
      const list = await listWorkspaceArticles(rootPath);
      setArticles(list);
    } catch {
      setArticles(deriveFallbackArticlesFromTree(tree));
    }
  }, [rootPath, tree]);

  useEffect(() => {
    if (fileListViewMode === "articles") {
      void loadArticles();
    }
  }, [fileListViewMode, loadArticles]);

  const filteredArticles = useMemo(() => {
    const q = articleFilter.trim().toLowerCase();
    const base = q
      ? articles.filter(
          (a) =>
            a.title.toLowerCase().includes(q) ||
            a.fileName.toLowerCase().includes(q) ||
            a.excerpt.toLowerCase().includes(q) ||
            a.relativePath.toLowerCase().includes(q),
        )
      : articles;

    return [...base].sort((a, b) => {
      if (fileListSort === "name") {
        return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
      }
      if (b.mtimeMs !== a.mtimeMs) {
        return b.mtimeMs - a.mtimeMs;
      }
      return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
    });
  }, [articleFilter, articles, fileListSort]);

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
  }, [tree, fileListViewMode]);

  useLayoutEffect(() => {
    if (inlineAction) {
      inlineInputRef.current?.focus();
      inlineInputRef.current?.select();
    }
  }, [inlineAction]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    window.addEventListener("mousedown", close);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("blur", close);
    };
  }, [contextMenu]);

  const handleOpenFolder = async () => {
    if (!isTauriRuntime()) return;
    setErrorMessage(null);
    try {
      const folder = await pickOpenWorkspaceDialog(t("dialog.openFolderTitle"));
      if (!folder) return;
      const scanned = await openWorkspace(folder);
      setWorkspace(scanned);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRefresh = async () => {
    if (!rootPath) return;
    try {
      const updated = await refreshWorkspaceTree(rootPath);
      updateTree(updated);
      setErrorMessage(null);
      if (fileListViewMode === "articles") {
        void loadArticles();
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const openPathFromSidebar = async (targetPath: string) => {
    if (normalizedActive === normalizePathForCompare(targetPath)) {
      return;
    }
    const existingTab = useEditorStore.getState().findTabByPath(targetPath);
    if (existingTab) {
      useEditorStore.getState().switchTab(existingTab.id);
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
      return;
    }
    const trimmed = inlineAction.value.trim();
    if (!trimmed) {
      setInlineAction(null);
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

  if (!tree || !rootPath) {
    return (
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
    );
  }

  const isArticlesView = fileListViewMode === "articles";
  const activeRowHeight = isArticlesView ? ARTICLE_ROW_HEIGHT : ROW_HEIGHT;
  const activeItemCount = isArticlesView ? filteredArticles.length : rows.length;
  const totalHeight = activeItemCount * activeRowHeight;
  const startIndex = Math.max(0, Math.floor(scrollTop / activeRowHeight) - OVERSCAN);
  const visibleCount = Math.ceil(viewportHeight / activeRowHeight) + OVERSCAN * 2;
  const endIndex = Math.min(activeItemCount, startIndex + visibleCount);
  const visibleRows = isArticlesView ? [] : rows.slice(startIndex, endIndex);
  const visibleArticles = isArticlesView ? filteredArticles.slice(startIndex, endIndex) : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Workspace header toolbar */}
      <div
        className="flex h-8 shrink-0 items-center justify-between border-b px-2.5"
        style={{ borderColor: "var(--taut-border)" }}
      >
        <span
          className="truncate text-[11px] font-semibold uppercase tracking-wide"
          title={rootPath}
          style={{ color: "var(--taut-text)" }}
        >
          {tree.name}
        </span>
        <div className="flex items-center gap-0.5">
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
              color: isArticlesView ? "var(--taut-accent)" : undefined,
            }}
            className="flex h-6 w-6 items-center justify-center rounded taut-hover"
          >
            {isArticlesView ? (
              <FolderTree className="h-3.5 w-3.5" />
            ) : (
              <LayoutList className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            title={t("tree.newFile")}
            aria-label={t("tree.newFile")}
            onClick={() => startCreate("create-file", rootPath)}
            className="flex h-6 w-6 items-center justify-center rounded taut-hover"
          >
            <FilePlus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title={t("tree.newFolder")}
            aria-label={t("tree.newFolder")}
            onClick={() => startCreate("create-dir", rootPath)}
            className="flex h-6 w-6 items-center justify-center rounded taut-hover"
          >
            <FolderPlus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title={t("tree.refresh")}
            aria-label={t("tree.refresh")}
            onClick={() => void handleRefresh()}
            className="flex h-6 w-6 items-center justify-center rounded taut-hover"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
          <button
            type="button"
            title={t("sidebar.openFolder")}
            aria-label={t("sidebar.openFolder")}
            onClick={() => void handleOpenFolder()}
            className="flex h-6 w-6 items-center justify-center rounded taut-hover"
          >
            <FolderOpen className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Articles view filter + sort bar */}
      {isArticlesView && (
        <div
          className="flex shrink-0 items-center gap-1.5 border-b px-2 py-1.5"
          style={{ borderColor: "var(--taut-border)" }}
        >
          <input
            type="text"
            value={articleFilter}
            onChange={(e) => setArticleFilter(e.target.value)}
            placeholder={t("tree.filterPlaceholder")}
            aria-label={t("tree.filterPlaceholder")}
            style={{
              backgroundColor: "var(--taut-bg)",
              borderColor: "var(--taut-border)",
              color: "var(--taut-text)",
            }}
            className="h-6 min-w-0 flex-1 rounded border px-2 text-[11px] outline-none"
          />
          <button
            type="button"
            data-testid="article-sort-toggle"
            title={fileListSort === "mtime" ? t("tree.sortByName") : t("tree.sortByModified")}
            aria-label={fileListSort === "mtime" ? t("tree.sortByName") : t("tree.sortByModified")}
            onClick={() => void setFileListSort(fileListSort === "mtime" ? "name" : "mtime")}
            style={{
              borderColor: "var(--taut-border)",
              color: "var(--taut-text-muted)",
            }}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded border taut-hover"
          >
            {fileListSort === "mtime" ? (
              <Clock className="h-3 w-3" />
            ) : (
              <ArrowDownAZ className="h-3.5 w-3.5" />
            )}
          </button>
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
            onBlur={() => setInlineAction(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitInlineAction();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setInlineAction(null);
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
      {!isArticlesView && draggedPath && (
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

      {/* Virtualized scroll viewport */}
      <div
        ref={viewportRef}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        onContextMenu={(e) => {
          if (isArticlesView) return;
          e.preventDefault();
          setContextMenu({ x: e.clientX, y: e.clientY, node: null });
        }}
        onDragOver={(e) => {
          if (!draggedPath || isArticlesView || e.target !== e.currentTarget) return;
          e.preventDefault();
          clearHoverExpandTimer();
          setDropTargetPath(rootPath);
        }}
        onDrop={(e) => {
          if (isArticlesView || e.target !== e.currentTarget) return;
          e.preventDefault();
          void handleDropOnFolder(rootPath);
        }}
        className="relative min-h-0 flex-1 overflow-y-auto py-1"
      >
        {activeItemCount === 0 ? (
          <div className="px-3 py-6 text-center text-xs opacity-60">{t("tree.emptyFolder")}</div>
        ) : isArticlesView ? (
          <div style={{ height: totalHeight, position: "relative" }}>
            {visibleArticles.map((article, idx) => {
              const absoluteIndex = startIndex + idx;
              const isSelected = normalizedActive === normalizePathForCompare(article.path);
              const dateLabel = formatShortArticleDate(article.mtimeMs, locale);

              return (
                <button
                  key={article.path}
                  type="button"
                  data-article-card={article.relativePath}
                  onClick={() => void openPathFromSidebar(article.path)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setContextMenu({
                      x: e.clientX,
                      y: e.clientY,
                      node: { path: article.path, name: article.fileName, isDir: false },
                    });
                  }}
                  style={{
                    position: "absolute",
                    top: absoluteIndex * ARTICLE_ROW_HEIGHT,
                    left: 6,
                    right: 6,
                    height: ARTICLE_ROW_HEIGHT - 4,
                    borderColor: isSelected
                      ? "color-mix(in srgb, var(--taut-accent) 45%, transparent)"
                      : "transparent",
                    backgroundColor: isSelected
                      ? "color-mix(in srgb, var(--taut-accent) 10%, transparent)"
                      : undefined,
                  }}
                  className="flex flex-col justify-between rounded-md border px-2.5 py-1.5 text-left transition-colors taut-hover"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="truncate text-xs font-medium"
                      style={{ color: isSelected ? "var(--taut-accent)" : "var(--taut-text)" }}
                      title={article.title}
                    >
                      {article.title}
                    </span>
                    {dateLabel && (
                      <span
                        className="shrink-0 text-[10px] opacity-65"
                        style={{ color: "var(--taut-text-muted)" }}
                      >
                        {dateLabel}
                      </span>
                    )}
                  </div>
                  <p
                    className="line-clamp-2 text-[11px] leading-snug opacity-75"
                    style={{ color: "var(--taut-text-muted)" }}
                  >
                    {article.excerpt || article.relativePath || t("tree.noExcerpt")}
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
              const isDropHighlight =
                row.node.isDir && dropTargetPath === row.node.path && draggedPath !== row.node.path;

              return (
                <div
                  key={row.node.path}
                  role="treeitem"
                  aria-selected={isSelected}
                  draggable
                  onDragStart={(e) => {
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
                  onClick={() => void handleSelectFile(row.node)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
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
                    color: isSelected ? "var(--taut-accent)" : "var(--taut-text)",
                    backgroundColor: isSelected
                      ? "color-mix(in srgb, var(--taut-accent) 12%, transparent)"
                      : isDropHighlight
                        ? "color-mix(in srgb, var(--taut-accent) 16%, transparent)"
                        : undefined,
                    outline: isDropHighlight ? "1px solid var(--taut-accent)" : undefined,
                    outlineOffset: isDropHighlight ? "-1px" : undefined,
                  }}
                  className={`flex cursor-pointer select-none items-center gap-1.5 text-xs transition-colors ${
                    isSelected ? "font-medium" : "taut-hover"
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

      {/* Right-click context menu */}
      {contextMenu && (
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
