export interface EmojiTriggerMatch {
  query: string;
  /** Number of characters to replace right before cursor (including the leading `:`). */
  triggerLength: number;
}

const EMOJI_TRIGGER_RE = /(?:^|[\s([{"'（【「“]):([a-z][a-z0-9_+-]{1,23})$/i;

/**
 * Matches a `:shortcode` Emoji trigger at the cursor (at least 2 characters after `:`,
 * starting with a letter and preceded by start-of-block or whitespace/opening punctuation),
 * cleanly rejecting URLs (`https://`), times (`12:30`), and identifier colons (`foo:bar`).
 */
export function parseEmojiTriggerInText(textBeforeCursor: string): EmojiTriggerMatch | null {
  if (!textBeforeCursor.includes(":")) return null;
  const match = EMOJI_TRIGGER_RE.exec(textBeforeCursor);
  if (!match) return null;
  const query = match[1].toLowerCase();
  return {
    query,
    triggerLength: query.length + 1,
  };
}
