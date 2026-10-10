import { create } from 'zustand';

/**
 * Who is typing, per conversation.
 *
 * A store rather than component state because the frame arrives on the room socket
 * (owned by LucidProvider) while the indicator renders in the Chat list and the thread
 * — neither of which is guaranteed to be mounted when it lands. Same reason the
 * attention board and worktree attention live in stores.
 *
 * Values are the timestamp of the last ping, not a boolean: the sender re-pings on a
 * throttle and the indicator expires on age. There is deliberately no "stopped typing"
 * message — that frame is exactly the one that gets dropped, and then the indicator
 * sticks forever, which is the bug everyone has seen in some chat app.
 *
 * Not persisted; it describes this second only.
 */
interface ChatTypingState {
  /** conversationId → epoch ms of the most recent typing ping. */
  typing: Record<string, number>;
  markTyping: (conversationId: string, at: number) => void;
  clearTyping: (conversationId: string) => void;
  /** Drop anything older than `cutoff`. No-ops (same object) when nothing expired, so
   *  a subscribed component doesn't re-render on every sweep. */
  expireBefore: (cutoff: number) => void;
}

export const useChatTypingStore = create<ChatTypingState>((set) => ({
  typing: {},

  markTyping: (conversationId, at) =>
    set((s) => ({ typing: { ...s.typing, [conversationId]: at } })),

  clearTyping: (conversationId) =>
    set((s) => {
      if (!(conversationId in s.typing)) return s;
      const { [conversationId]: _gone, ...rest } = s.typing;
      return { typing: rest };
    }),

  expireBefore: (cutoff) =>
    set((s) => {
      const kept = Object.fromEntries(
        Object.entries(s.typing).filter(([, at]) => at > cutoff),
      );
      return Object.keys(kept).length === Object.keys(s.typing).length
        ? s
        : { typing: kept };
    }),
}));

/** Whether someone is typing in this conversation. A selector so a row re-renders only
 *  when its own thread changes, not whenever anyone anywhere starts typing. */
export function useIsTyping(conversationId: string | undefined): boolean {
  return useChatTypingStore((s) =>
    conversationId ? conversationId in s.typing : false,
  );
}
