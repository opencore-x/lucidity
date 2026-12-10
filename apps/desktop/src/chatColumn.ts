export const CHAT_COLUMN_MIN = 640;
export const CHAT_COLUMN_MAX = 1800;
export const chatColumnKey = 'lucidity.chat-column.v1';

/** Whole pixels within range, or undefined when the text is not a number. */
export function parseChatColumn(text: string): number | undefined {
  const value = text.trim();
  if (!/^\d{1,5}$/.test(value)) return undefined;
  return Math.min(CHAT_COLUMN_MAX, Math.max(CHAT_COLUMN_MIN, Number(value)));
}

export function readChatColumn(storage: Pick<Storage, 'getItem'>): number | undefined {
  try {
    const saved = storage.getItem(chatColumnKey);
    return saved === null ? undefined : parseChatColumn(saved);
  } catch { return undefined; }
}

/** The preferred width, but never wider than the pane minus its 28px side padding. */
export function chatColumnWidth(width: number) {
  return `min(${width}px, calc(100% - 56px))`;
}
