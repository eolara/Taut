import type { OutlineHeading } from "./outline";

export interface OutlineVisibleItem {
  heading: OutlineHeading;
  /** Whether this heading has at least one nested descendant heading (`level > heading.level`). */
  hasChildren: boolean;
  /** Whether this heading is currently collapsed (always false while search filtering is active). */
  isCollapsed: boolean;
  /** True when the heading text directly matched the active search query. */
  isDirectMatch: boolean;
  /** True when shown only to preserve ancestor hierarchy for a matched descendant heading. */
  isAncestorContext: boolean;
  /** Start index of matched substring in `heading.text`, or -1 when unmatched. */
  matchStart: number;
  /** Length of matched substring in `heading.text`, or 0 when unmatched. */
  matchLength: number;
}

/**
 * Computes parent heading array indices and child ownership flags in a single O(N) stack pass.
 */
function analyzeOutlineHierarchy(headings: readonly OutlineHeading[]): {
  parentPos: Int32Array;
  hasChildren: Uint8Array;
} {
  const n = headings.length;
  const parentPos = new Int32Array(n).fill(-1);
  const hasChildren = new Uint8Array(n);
  const stack: number[] = [];

  for (let i = 0; i < n; i += 1) {
    const level = headings[i].level;
    while (stack.length > 0 && headings[stack[stack.length - 1]].level >= level) {
      stack.pop();
    }
    if (stack.length > 0) {
      const parent = stack[stack.length - 1];
      parentPos[i] = parent;
      hasChildren[parent] = 1;
    }
    stack.push(i);
  }

  return { parentPos, hasChildren };
}

/**
 * Returns the `heading.index` of every heading that owns at least one nested descendant heading.
 */
export function collectCollapsibleHeadingIndices(headings: readonly OutlineHeading[]): number[] {
  const { hasChildren } = analyzeOutlineHierarchy(headings);
  const out: number[] = [];
  for (let i = 0; i < headings.length; i += 1) {
    if (hasChildren[i] === 1) {
      out.push(headings[i].index);
    }
  }
  return out;
}

/**
 * Computes the visible outline items after applying either:
 * - active keyword search (direct matches + their ancestor breadcrumb chain, ignoring collapsed state), or
 * - collapsible heading tree state when no search query is active.
 */
export function buildVisibleOutlineItems(
  headings: readonly OutlineHeading[],
  collapsedIndices: ReadonlySet<number>,
  rawQuery: string,
): { items: OutlineVisibleItem[]; directMatchCount: number } {
  const n = headings.length;
  if (n === 0) {
    return { items: [], directMatchCount: 0 };
  }

  const { parentPos, hasChildren } = analyzeOutlineHierarchy(headings);
  const query = rawQuery.trim().toLowerCase();

  if (query.length > 0) {
    const matchStarts = new Int32Array(n).fill(-1);
    const keep = new Uint8Array(n);
    let directMatchCount = 0;

    for (let i = 0; i < n; i += 1) {
      const pos = headings[i].text.toLowerCase().indexOf(query);
      if (pos !== -1) {
        matchStarts[i] = pos;
        keep[i] = 1;
        directMatchCount += 1;
        let p = parentPos[i];
        while (p !== -1) {
          keep[p] = 1;
          p = parentPos[p];
        }
      }
    }

    const items: OutlineVisibleItem[] = [];
    for (let i = 0; i < n; i += 1) {
      if (keep[i] === 0) continue;
      const isDirect = matchStarts[i] !== -1;
      items.push({
        heading: headings[i],
        hasChildren: hasChildren[i] === 1,
        isCollapsed: false,
        isDirectMatch: isDirect,
        isAncestorContext: !isDirect,
        matchStart: isDirect ? matchStarts[i] : -1,
        matchLength: isDirect ? query.length : 0,
      });
    }
    return { items, directMatchCount };
  }

  const items: OutlineVisibleItem[] = [];
  let collapsedLevel: number | null = null;

  for (let i = 0; i < n; i += 1) {
    const heading = headings[i];
    if (collapsedLevel !== null) {
      if (heading.level > collapsedLevel) {
        continue;
      }
      collapsedLevel = null;
    }

    const ownsChildren = hasChildren[i] === 1;
    const isCollapsed = ownsChildren && collapsedIndices.has(heading.index);
    items.push({
      heading,
      hasChildren: ownsChildren,
      isCollapsed,
      isDirectMatch: false,
      isAncestorContext: false,
      matchStart: -1,
      matchLength: 0,
    });

    if (isCollapsed) {
      collapsedLevel = heading.level;
    }
  }

  return { items, directMatchCount: 0 };
}
