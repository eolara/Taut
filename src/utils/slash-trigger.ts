export interface SlashTriggerMatch {
  query: string;
  /** Number of characters to delete right before cursor (including the leading `/`). */
  triggerLength: number;
}

const MAX_SLASH_QUERY_LEN = 24;

/**
 * Matches a clean `/` slash command trigger at the start of an otherwise empty paragraph
 * (e.g. `/`, `/table`, `/公式`), rejecting paths (`/usr/local`) and spaced text (`/ hello`).
 */
export function parseSlashTriggerInParagraph(
  textBeforeCursor: string,
  textAfterCursor: string,
): SlashTriggerMatch | null {
  if (textAfterCursor.trim().length > 0) {
    return null;
  }
  if (!textBeforeCursor.startsWith("/")) {
    return null;
  }
  const query = textBeforeCursor.slice(1);
  if (query.length > MAX_SLASH_QUERY_LEN) {
    return null;
  }
  if (/[\s/]/.test(query)) {
    return null;
  }
  return {
    query,
    triggerLength: textBeforeCursor.length,
  };
}
