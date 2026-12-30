import type { FileNode } from "@/services/tauri-api";

export interface FlatTreeRow {
  node: FileNode;
  depth: number;
  isExpanded: boolean;
  parentPath: string | null;
}

/**
 * Flattens a hierarchical workspace tree into visible rows based on currently
 * expanded folder paths, enabling fixed-row virtual scrolling for 500+ files.
 */
export function flattenFileTree(
  root: FileNode | null,
  expandedPaths: ReadonlySet<string>,
): FlatTreeRow[] {
  if (!root || !root.children) {
    return [];
  }

  const rows: FlatTreeRow[] = [];

  const visit = (nodes: FileNode[], depth: number, parentPath: string | null) => {
    for (const node of nodes) {
      const isExpanded = node.isDir && expandedPaths.has(node.path);
      rows.push({ node, depth, isExpanded, parentPath });
      if (isExpanded && node.children && node.children.length > 0) {
        visit(node.children, depth + 1, node.path);
      }
    }
  };

  visit(root.children, 0, null);
  return rows;
}

export function normalizePathForCompare(path: string): string {
  return path
    .replace(/\\/g, "/")
    .replace(/^\/\/\?\//, "")
    .toLowerCase();
}

export function collectAncestorFolderPaths(root: FileNode | null, targetPath: string): string[] {
  if (!root) {
    return [];
  }
  const normalizedTarget = normalizePathForCompare(targetPath);
  const ancestors: string[] = [];

  const dfs = (node: FileNode, stack: string[]): boolean => {
    if (normalizePathForCompare(node.path) === normalizedTarget) {
      ancestors.push(...stack);
      return true;
    }
    if (!node.children) {
      return false;
    }
    const nextStack = node.isDir ? [...stack, node.path] : stack;
    for (const child of node.children) {
      if (dfs(child, nextStack)) {
        return true;
      }
    }
    return false;
  };

  dfs(root, []);
  return ancestors;
}

export interface WorkspaceFileItem {
  path: string;
  name: string;
  relativePath: string;
}

/**
 * Recursively collects all non-directory files under a workspace root with clean
 * forward-slash relative paths for instant Quick Open search.
 */
export function collectWorkspaceFiles(root: FileNode | null): WorkspaceFileItem[] {
  if (!root || !root.children) {
    return [];
  }

  const results: WorkspaceFileItem[] = [];

  const visit = (nodes: FileNode[], prefix: string) => {
    for (const node of nodes) {
      const rel = prefix ? `${prefix}/${node.name}` : node.name;
      if (node.isDir) {
        if (node.children && node.children.length > 0) {
          visit(node.children, rel);
        }
      } else {
        results.push({
          path: node.path,
          name: node.name,
          relativePath: rel,
        });
      }
    }
  };

  visit(root.children, "");
  return results;
}

/**
 * Filters a workspace tree by case-insensitive filename/folder substring, pruning non-matching
 * branches while returning flattened rows with every matching ancestor folder expanded.
 */
export function filterAndFlattenFileTree(root: FileNode | null, rawQuery: string): FlatTreeRow[] {
  if (!root || !root.children) {
    return [];
  }
  const query = rawQuery.trim().toLowerCase();
  if (!query) {
    return [];
  }

  const prune = (nodes: FileNode[]): FileNode[] => {
    const kept: FileNode[] = [];
    for (const node of nodes) {
      const selfMatches = node.name.toLowerCase().includes(query);
      if (node.isDir) {
        if (selfMatches) {
          kept.push(node);
        } else if (node.children && node.children.length > 0) {
          const matchedChildren = prune(node.children);
          if (matchedChildren.length > 0) {
            kept.push({ ...node, children: matchedChildren });
          }
        }
      } else if (selfMatches) {
        kept.push(node);
      }
    }
    return kept;
  };

  const prunedChildren = prune(root.children);
  const rows: FlatTreeRow[] = [];
  const visit = (nodes: FileNode[], depth: number, parentPath: string | null) => {
    for (const node of nodes) {
      const hasKids = Boolean(node.isDir && node.children && node.children.length > 0);
      rows.push({ node, depth, isExpanded: hasKids, parentPath });
      if (hasKids && node.children) {
        visit(node.children, depth + 1, node.path);
      }
    }
  };
  visit(prunedChildren, 0, null);
  return rows;
}
