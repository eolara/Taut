import { Fragment, type Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { type EditorState, TextSelection, type Transaction } from "@milkdown/kit/prose/state";
import { extractHeadingsFromMarkdown, type OutlineHeading } from "./outline";

export type SectionDropPlacement = "before" | "after";

export interface SectionLineBounds {
  /** 0-based inclusive start line index */
  startIdx: number;
  /** 0-based exclusive end line index */
  endIdx: number;
}

/**
 * Computes the inclusive-start / exclusive-end 0-based line range owned by `headings[sectionIdx]`,
 * spanning through all nested child subheadings (`level > heading.level`) until the next sibling
 * or higher-level heading.
 */
export function computeSectionLineBounds(
  headings: readonly OutlineHeading[],
  sectionIdx: number,
  totalLines: number,
): SectionLineBounds | null {
  const target = headings[sectionIdx];
  if (!target) return null;

  const startIdx = Math.max(0, Math.min(target.line - 1, totalLines));
  let endIdx = totalLines;
  for (let i = sectionIdx + 1; i < headings.length; i += 1) {
    if (headings[i].level <= target.level) {
      endIdx = Math.max(startIdx, Math.min(headings[i].line - 1, totalLines));
      break;
    }
  }
  return { startIdx, endIdx };
}

/**
 * Computes the last heading index (inclusive) belonging to `sourceIdx`'s subtree.
 */
export function findSectionSubtreeEndHeadingIndex(
  headings: readonly OutlineHeading[],
  sourceIdx: number,
): number {
  const root = headings[sourceIdx];
  if (!root) return sourceIdx;
  let end = sourceIdx;
  for (let i = sourceIdx + 1; i < headings.length; i += 1) {
    if (headings[i].level <= root.level) break;
    end = i;
  }
  return end;
}

/**
 * Validates whether dragging `sourceIdx` before/after `targetIdx` produces a legal, non-noop move
 * without nesting a parent section inside its own descendant headings.
 */
export function canDropOutlineSection(
  headings: readonly OutlineHeading[],
  sourceIdx: number,
  targetIdx: number,
  placement: SectionDropPlacement,
): boolean {
  if (
    sourceIdx < 0 ||
    targetIdx < 0 ||
    sourceIdx >= headings.length ||
    targetIdx >= headings.length
  ) {
    return false;
  }
  const subtreeEnd = findSectionSubtreeEndHeadingIndex(headings, sourceIdx);
  // Cannot drop onto itself or any descendant inside its own section subtree.
  if (targetIdx >= sourceIdx && targetIdx <= subtreeEnd) {
    return false;
  }
  // Dropping right before the next heading immediately after the subtree is a no-op.
  if (placement === "before" && targetIdx === subtreeEnd + 1) {
    return false;
  }
  // Dropping right after the heading immediately preceding source (when its subtree ends at sourceIdx - 1) is a no-op.
  if (placement === "after") {
    const targetSubtreeEnd = findSectionSubtreeEndHeadingIndex(headings, targetIdx);
    if (targetSubtreeEnd + 1 === sourceIdx) {
      return false;
    }
  }
  return true;
}

/**
 * Reorders a Markdown section (heading + all descendant subheadings and body blocks)
 * before or after `targetIdx`, always preserving leading YAML Frontmatter intact.
 * Returns `null` if the drop is invalid or a no-op.
 */
export function reorderMarkdownSection(
  markdown: string,
  sourceIdx: number,
  targetIdx: number,
  placement: SectionDropPlacement,
): string | null {
  const headings = extractHeadingsFromMarkdown(markdown);
  if (!canDropOutlineSection(headings, sourceIdx, targetIdx, placement)) {
    return null;
  }

  const hasTrailingNewline = markdown.endsWith("\n");
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  if (hasTrailingNewline && lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  const sourceBounds = computeSectionLineBounds(headings, sourceIdx, lines.length);
  const targetBounds = computeSectionLineBounds(headings, targetIdx, lines.length);
  if (!sourceBounds || !targetBounds) return null;

  const extracted = lines.slice(sourceBounds.startIdx, sourceBounds.endIdx);
  const remaining = [...lines.slice(0, sourceBounds.startIdx), ...lines.slice(sourceBounds.endIdx)];

  const rawInsertLine = placement === "before" ? targetBounds.startIdx : targetBounds.endIdx;
  const removedLen = sourceBounds.endIdx - sourceBounds.startIdx;
  const adjustedInsert =
    rawInsertLine > sourceBounds.startIdx ? rawInsertLine - removedLen : rawInsertLine;
  const safeInsert = Math.max(0, Math.min(adjustedInsert, remaining.length));

  const nextLines = [
    ...remaining.slice(0, safeInsert),
    ...extracted,
    ...remaining.slice(safeInsert),
  ];

  const joined = nextLines.join("\n");
  return hasTrailingNewline ? `${joined}\n` : joined;
}

/**
 * Reorders a top-level heading section directly in ProseMirror as a single undoable transaction,
 * using surgical local `delete` + `insert` so untouched CodeMirror / Mermaid NodeViews are never
 * destroyed or remounted, while skipping empty headings to stay index-aligned with the Outline
 * and keeping leading `frontmatter` pinned at index 0.
 */
export function reorderProseMirrorSection(
  state: EditorState,
  sourceIdx: number,
  targetIdx: number,
  placement: SectionDropPlacement,
): Transaction | null {
  const doc = state.doc;
  const topHeadings: Array<{
    childIndex: number;
    level: OutlineHeading["level"];
    text: string;
  }> = [];

  const children: ProseMirrorNode[] = [];
  const childOffsets: number[] = [];
  let runningOffset = 0;

  for (let i = 0; i < doc.childCount; i += 1) {
    const child = doc.child(i);
    children.push(child);
    childOffsets.push(runningOffset);
    runningOffset += child.nodeSize;

    // Match `extractHeadingsFromMarkdown`: ignore empty headings so Outline indices never drift.
    if (child.type.name === "heading" && child.textContent.trim().length > 0) {
      topHeadings.push({
        childIndex: i,
        level: Math.max(1, Math.min(6, Number(child.attrs.level) || 1)) as OutlineHeading["level"],
        text: child.textContent.trim(),
      });
    }
  }
  childOffsets.push(runningOffset);

  const pseudoOutline: OutlineHeading[] = topHeadings.map((h, idx) => ({
    index: idx,
    level: h.level,
    text: h.text,
    line: h.childIndex + 1,
  }));

  if (!canDropOutlineSection(pseudoOutline, sourceIdx, targetIdx, placement)) {
    return null;
  }

  const getChildBounds = (headingIdx: number) => {
    const startChild = topHeadings[headingIdx].childIndex;
    const rootLevel = topHeadings[headingIdx].level;
    let endChild = doc.childCount;
    for (let i = headingIdx + 1; i < topHeadings.length; i += 1) {
      if (topHeadings[i].level <= rootLevel) {
        endChild = topHeadings[i].childIndex;
        break;
      }
    }
    return { startChild, endChild };
  };

  const src = getChildBounds(sourceIdx);
  const tgt = getChildBounds(targetIdx);

  const srcFrom = childOffsets[src.startChild];
  const srcTo = childOffsets[src.endChild];
  if (srcTo <= srcFrom) return null;

  const minInsertChild = children[0]?.type.name === "frontmatter" ? 1 : 0;
  const rawInsertChild = placement === "before" ? tgt.startChild : tgt.endChild;
  const safeInsertChild = Math.max(minInsertChild, Math.min(rawInsertChild, children.length));
  const rawInsertPos = childOffsets[safeInsertChild];

  const movedNodes = children.slice(src.startChild, src.endChild);

  // Surgical local move: delete only the moved slice, map the target offset, then insert.
  const tr = state.tr.delete(srcFrom, srcTo);
  const mappedInsertPos = tr.mapping.map(rawInsertPos);
  tr.insert(mappedInsertPos, Fragment.fromArray(movedNodes));

  const caretPos = Math.min(mappedInsertPos + 1, tr.doc.content.size);
  tr.setSelection(TextSelection.near(tr.doc.resolve(caretPos))).scrollIntoView();
  return tr;
}
