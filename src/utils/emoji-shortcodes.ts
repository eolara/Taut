export interface EmojiEntry {
  shortcode: string;
  emoji: string;
  aliases?: readonly string[];
}

/** Curated ~110 high-frequency writing, technical documentation, and everyday emojis. */
export const EMOJI_SHORTCODES: readonly EmojiEntry[] = [
  // Status & Tech Docs
  { shortcode: "check", emoji: "✅", aliases: ["white_check_mark", "done", "ok", "pass"] },
  { shortcode: "x", emoji: "❌", aliases: ["cross", "fail", "no"] },
  { shortcode: "warning", emoji: "⚠️", aliases: ["warn", "alert", "caution"] },
  { shortcode: "info", emoji: "ℹ️", aliases: ["information"] },
  { shortcode: "bulb", emoji: "💡", aliases: ["idea", "tip", "lightbulb"] },
  { shortcode: "fire", emoji: "🔥", aliases: ["hot", "lit"] },
  { shortcode: "rocket", emoji: "🚀", aliases: ["launch", "ship", "release"] },
  { shortcode: "sparkles", emoji: "✨", aliases: ["new", "feature", "magic", "shine"] },
  { shortcode: "star", emoji: "⭐", aliases: ["favorite", "best"] },
  { shortcode: "zap", emoji: "⚡", aliases: ["fast", "perf", "lightning"] },
  { shortcode: "bug", emoji: "🐛", aliases: ["fix", "issue"] },
  { shortcode: "wrench", emoji: "🔧", aliases: ["tool", "config", "settings"] },
  { shortcode: "hammer", emoji: "🔨", aliases: ["build", "refactor"] },
  { shortcode: "gear", emoji: "⚙️", aliases: ["cog", "engine"] },
  { shortcode: "package", emoji: "📦", aliases: ["box", "bundle", "dep"] },
  { shortcode: "lock", emoji: "🔒", aliases: ["security", "private", "secure"] },
  { shortcode: "key", emoji: "🔑", aliases: ["secret", "token", "auth"] },
  { shortcode: "shield", emoji: "🛡️", aliases: ["protect", "safe"] },
  { shortcode: "memo", emoji: "📝", aliases: ["note", "docs", "write", "edit"] },
  { shortcode: "book", emoji: "📖", aliases: ["read", "guide", "manual"] },
  { shortcode: "books", emoji: "📚", aliases: ["library", "docs"] },
  { shortcode: "bookmark", emoji: "🔖", aliases: ["tag", "version"] },
  { shortcode: "pin", emoji: "📌", aliases: ["pushpin", "important"] },
  { shortcode: "paperclip", emoji: "📎", aliases: ["attach", "file"] },
  { shortcode: "link", emoji: "🔗", aliases: ["url", "chain"] },
  { shortcode: "folder", emoji: "📁", aliases: ["dir", "directory"] },
  { shortcode: "file", emoji: "📄", aliases: ["page", "document"] },
  { shortcode: "search", emoji: "🔍", aliases: ["mag", "find"] },
  { shortcode: "chart", emoji: "📊", aliases: ["stats", "bar_chart", "metrics"] },
  { shortcode: "trending", emoji: "📈", aliases: ["chart_up", "growth"] },
  { shortcode: "calendar", emoji: "📅", aliases: ["date", "schedule"] },
  { shortcode: "clock", emoji: "🕒", aliases: ["time", "wait"] },
  { shortcode: "hourglass", emoji: "⏳", aliases: ["pending", "loading"] },
  { shortcode: "bell", emoji: "🔔", aliases: ["notify", "reminder"] },
  { shortcode: "megaphone", emoji: "📣", aliases: ["announce", "news"] },
  { shortcode: "trophy", emoji: "🏆", aliases: ["win", "award", "goal"] },
  { shortcode: "target", emoji: "🎯", aliases: ["bullseye", "focus", "aim"] },
  { shortcode: "flag", emoji: "🚩", aliases: ["milestone", "red_flag"] },
  { shortcode: "compass", emoji: "🧭", aliases: ["roadmap", "direction"] },
  { shortcode: "globe", emoji: "🌐", aliases: ["web", "i18n", "world"] },
  { shortcode: "laptop", emoji: "💻", aliases: ["computer", "dev", "code"] },
  { shortcode: "keyboard", emoji: "⌨️", aliases: ["shortcut", "typing"] },
  { shortcode: "camera", emoji: "📷", aliases: ["photo", "screenshot"] },
  { shortcode: "art", emoji: "🎨", aliases: ["theme", "design", "ui", "style"] },
  { shortcode: "broom", emoji: "🧹", aliases: ["clean", "cleanup", "chore"] },
  { shortcode: "recycle", emoji: "♻️", aliases: ["refactor", "reuse"] },
  { shortcode: "trash", emoji: "🗑️", aliases: ["delete", "remove"] },
  { shortcode: "test_tube", emoji: "🧪", aliases: ["test", "experiment", "lab"] },
  { shortcode: "microscope", emoji: "🔬", aliases: ["research", "inspect"] },
  { shortcode: "robot", emoji: "🤖", aliases: ["ai", "bot", "auto"] },
  { shortcode: "brain", emoji: "🧠", aliases: ["think", "smart"] },
  // Smileys & Reactions
  { shortcode: "smile", emoji: "😊", aliases: ["blush", "happy"] },
  { shortcode: "grin", emoji: "😄", aliases: ["grinning", "haha"] },
  { shortcode: "joy", emoji: "😂", aliases: ["laugh", "lol"] },
  { shortcode: "wink", emoji: "😉", aliases: ["blink"] },
  { shortcode: "sunglasses", emoji: "😎", aliases: ["cool"] },
  { shortcode: "thinking", emoji: "🤔", aliases: ["hmm", "wonder"] },
  { shortcode: "sweat_smile", emoji: "😅", aliases: ["phew", "nervous"] },
  { shortcode: "sob", emoji: "😭", aliases: ["cry"] },
  { shortcode: "angry", emoji: "😠", aliases: ["mad"] },
  { shortcode: "exploding_head", emoji: "🤯", aliases: ["mindblown", "wow"] },
  { shortcode: "party", emoji: "🥳", aliases: ["celebrate"] },
  { shortcode: "tada", emoji: "🎉", aliases: ["congrats", "hooray"] },
  { shortcode: "confetti", emoji: "🎊", aliases: ["celebration"] },
  { shortcode: "eyes", emoji: "👀", aliases: ["look", "review", "watch"] },
  { shortcode: "wave", emoji: "👋", aliases: ["hi", "hello", "bye"] },
  { shortcode: "thumbsup", emoji: "👍", aliases: ["+1", "yes", "like", "approve"] },
  { shortcode: "thumbsdown", emoji: "👎", aliases: ["-1", "dislike"] },
  { shortcode: "clap", emoji: "👏", aliases: ["bravo", "applause"] },
  { shortcode: "pray", emoji: "🙏", aliases: ["thanks", "please"] },
  { shortcode: "muscle", emoji: "💪", aliases: ["strong", "power"] },
  { shortcode: "ok_hand", emoji: "👌", aliases: ["perfect"] },
  { shortcode: "point_right", emoji: "👉", aliases: ["right", "see"] },
  { shortcode: "point_down", emoji: "👇", aliases: ["below"] },
  { shortcode: "raised_hands", emoji: "🙌", aliases: ["yay"] },
  // Hearts & Symbols
  { shortcode: "heart", emoji: "❤️", aliases: ["love", "red_heart"] },
  { shortcode: "blue_heart", emoji: "💙", aliases: ["heart_blue"] },
  { shortcode: "green_heart", emoji: "💚", aliases: ["heart_green"] },
  { shortcode: "100", emoji: "💯", aliases: ["hundred", "perfect"] },
  { shortcode: "question", emoji: "❓", aliases: ["ask", "help"] },
  { shortcode: "exclamation", emoji: "❗", aliases: ["bang"] },
  { shortcode: "plus", emoji: "➕", aliases: ["add"] },
  { shortcode: "minus", emoji: "➖", aliases: ["sub"] },
  { shortcode: "arrow_right", emoji: "➡️", aliases: ["next"] },
  { shortcode: "arrow_left", emoji: "⬅️", aliases: ["prev", "back"] },
  { shortcode: "arrow_up", emoji: "⬆️", aliases: ["up"] },
  { shortcode: "arrow_down", emoji: "⬇️", aliases: ["down"] },
  { shortcode: "repeat", emoji: "🔁", aliases: ["loop", "sync"] },
  { shortcode: "green_circle", emoji: "🟢", aliases: ["online", "pass", "p2"] },
  { shortcode: "yellow_circle", emoji: "🟡", aliases: ["pending", "p1"] },
  { shortcode: "red_circle", emoji: "🔴", aliases: ["blocker", "p0"] },
  { shortcode: "blue_circle", emoji: "🔵", aliases: ["info_dot"] },
  // Everyday / Lifestyle
  { shortcode: "coffee", emoji: "☕", aliases: ["cafe", "break"] },
  { shortcode: "tea", emoji: "🍵", aliases: ["matcha"] },
  { shortcode: "sun", emoji: "☀️", aliases: ["sunny", "light"] },
  { shortcode: "moon", emoji: "🌙", aliases: ["night", "dark"] },
  { shortcode: "cloud", emoji: "☁️", aliases: ["sync"] },
  { shortcode: "rainbow", emoji: "🌈", aliases: ["color"] },
  { shortcode: "seedling", emoji: "🌱", aliases: ["grow", "start", "draft"] },
  { shortcode: "tree", emoji: "🌲", aliases: ["nature"] },
  { shortcode: "gem", emoji: "💎", aliases: ["polish", "quality"] },
  { shortcode: "gift", emoji: "🎁", aliases: ["present", "bonus"] },
  { shortcode: "music", emoji: "🎵", aliases: ["note_music"] },
  { shortcode: "inbox", emoji: "📥", aliases: ["import", "download"] },
  { shortcode: "outbox", emoji: "📤", aliases: ["export", "upload"] },
  { shortcode: "email", emoji: "✉️", aliases: ["mail", "envelope"] },
  { shortcode: "speech", emoji: "💬", aliases: ["comment", "chat"] },
];

export function filterEmojiShortcodes(query: string, limit = 8): EmojiEntry[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  const exact: EmojiEntry[] = [];
  const shortcodePrefix: EmojiEntry[] = [];
  const aliasPrefix: EmojiEntry[] = [];
  const substring: EmojiEntry[] = [];

  for (const entry of EMOJI_SHORTCODES) {
    if (entry.shortcode === needle || entry.aliases?.includes(needle)) {
      exact.push(entry);
      continue;
    }
    if (entry.shortcode.startsWith(needle)) {
      shortcodePrefix.push(entry);
      continue;
    }
    if (entry.aliases?.some((alias) => alias.startsWith(needle))) {
      aliasPrefix.push(entry);
      continue;
    }
    if (
      entry.shortcode.includes(needle) ||
      entry.aliases?.some((alias) => alias.includes(needle))
    ) {
      substring.push(entry);
    }
  }

  return [...exact, ...shortcodePrefix, ...aliasPrefix, ...substring].slice(0, limit);
}
