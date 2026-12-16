import { useCallback, useEffect, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { uuidv7 } from 'uuidv7';
import { conversationsApi } from '@/api/social';
import type { ChatEvent } from '@/lib/roomClient';
import { useChatTypingStore } from '@/stores/chatTypingStore';
import type { MessageWithAuthor } from '@lucidity/shared';
import { hasActiveLucid } from '@/lib/lucidInvocationView';

const listKey = ['conversations'] as const;
const threadKey = (id: string, joinedVersion?: number) => joinedVersion === undefined
  ? ['conversations', id, 'messages'] as const : ['conversations', id, 'messages', joinedVersion] as const;

export function useConversations() {
  return useQuery({ queryKey: listKey, queryFn: conversationsApi.list, refetchInterval: 10_000 });
}

export function useTotalUnread(): number {
  const { data } = useConversations();
  return data?.reduce((n, c) => n + (c.unreadCount ?? 0), 0) ?? 0;
}

export function useMessages(conversationId: string | undefined, joinedVersion?: number, active = true) {
  return useQuery({
    queryKey: threadKey(conversationId ?? '', joinedVersion),
    queryFn: () => conversationsApi.messages(conversationId!),
    enabled: !!conversationId && active,
    refetchInterval: (query) => hasActiveLucid(query.state.data) ? 3000 : 10_000,
  });
}

/** Find-or-create a DM, then hand back the id so the caller can navigate to it. */
export function useOpenConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (handle: string) => conversationsApi.open(handle),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: listKey });
    },
  });
}

/**
 * Send with an optimistic bubble.
 *
 * The id is generated HERE and sent to the server, which is what makes the optimistic
 * message and the real one the same message rather than two. Without it the bubble has
 * a temp id, the server invents a different one, and reconciliation has to guess by
 * content and timestamp — which breaks the moment someone sends the same text twice.
 * It also makes a retry after a lost response idempotent server-side.
 */
export function useSendMessage(conversationId: string, joinedVersion?: number) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ content, id, replyToId }: { content: string; id: string; replyToId?: string }) =>
      conversationsApi.send(conversationId, content, id, replyToId, joinedVersion !== undefined),

    onMutate: async ({ content, id, replyToId }) => {
      await queryClient.cancelQueries({ queryKey: threadKey(conversationId, joinedVersion) });
      const previous = queryClient.getQueryData<MessageWithAuthor[]>(
        threadKey(conversationId, joinedVersion),
      );

      // `pending: true` marks it un-acked so the UI can show a clock rather than a
      // tick. It isn't part of the server shape, which is why it's stripped on success.
      const optimistic = {
        id,
        conversationId,
        senderUserId: 'me',
        senderKind: 'human' as const,
        content,
        replyToId,
        createdAt: new Date(),
        authorHandle: null,
        authorName: 'You',
        authorAvatarUrl: null,
        pending: true,
      } as MessageWithAuthor & { pending: boolean };

      queryClient.setQueryData<MessageWithAuthor[]>(
        threadKey(conversationId, joinedVersion),
        (old) => [...(old ?? []), optimistic],
      );
      return { previous };
    },

    onSuccess: (saved) => {
      // Replace by id — same id, so this is an in-place upgrade of the optimistic row
      // rather than an append. The server's copy has the real sender and timestamp.
      queryClient.setQueryData<MessageWithAuthor[]>(
        threadKey(conversationId, joinedVersion),
        (old) => old?.map((m) => (m.id === saved.id ? { ...saved } : m)),
      );
      queryClient.invalidateQueries({ queryKey: listKey });
    },

    onError: (_err, _vars, context) => {
      queryClient.setQueryData(threadKey(conversationId, joinedVersion), context?.previous ?? []);
    },
  });
}

export function useReceipts(conversationId: string | undefined, visible: boolean) {
  return useQuery({
    queryKey: ['conversations', conversationId, 'receipts'],
    queryFn: () => conversationsApi.receipts(conversationId!),
    enabled: !!conversationId && visible,
    refetchInterval: 10_000,
  });
}

export function useMarkRead(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (messageIds: string[]) => conversationsApi.markRead(conversationId, messageIds),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: listKey, exact: true }),
  });
}

/**
 * Throttled typing pings.
 *
 * The server frame is ephemeral, so the only cost of over-sending is bandwidth — but
 * one request per keystroke is a lot of requests. Ping at most every few seconds while
 * the user is actively typing; the recipient's indicator expires on its own, so
 * there's deliberately no "stopped typing" message to get lost.
 */
const TYPING_THROTTLE_MS = 3000;

export function useTypingPing(conversationId: string | undefined) {
  const lastSent = useRef(0);
  return useCallback(() => {
    if (!conversationId) return;
    const now = Date.now();
    if (now - lastSent.current < TYPING_THROTTLE_MS) return;
    lastSent.current = now;
    // Fire-and-forget: nothing is stored and the server drops it when the other side
    // is away, so a failure is never worth surfacing.
    void conversationsApi.typing(conversationId).catch(() => {});
  }, [conversationId]);
}

/** How long a typing indicator stays up without a refresh ping. Comfortably longer
 *  than the sender's 3s throttle so a continuously-typing peer never flickers. */
const TYPING_EXPIRY_MS = 5000;

/**
 * Applies server-pushed chat frames to the React Query cache and the typing store.
 *
 * Returned as a plain callback rather than wired to component state, because the frame
 * arrives on the room socket (owned by LucidProvider) while the UI that renders it may
 * not be mounted. Typing therefore goes to a store; messages and receipts go to the
 * query cache.
 *
 * Every branch is written so that dropping the frame leaves the app correct-but-stale
 * rather than wrong — that's what keeps a flaky socket a latency problem instead of a
 * correctness one.
 */
export function useChatEventSink() {
  const queryClient = useQueryClient();

  return useCallback(
    (event: ChatEvent) => {
      const { markTyping, clearTyping } = useChatTypingStore.getState();

      if (event.type === 'group_changed') {
        void queryClient.invalidateQueries({ queryKey: listKey, exact: true }).then(() => {
          void queryClient.invalidateQueries({ queryKey: ['conversations', event.conversationId] });
        });
        return;
      }

      if (event.type === 'typing') {
        markTyping(event.conversationId, Date.now());
        return;
      }

      if (event.type === 'message') {
        const { conversationId, message } = event;
        queryClient.setQueryData<MessageWithAuthor[]>(
          threadKey(conversationId),
          (old) => {
            if (!old) return old; // thread not loaded — its own fetch will include this
            // Dedup by id. The sender also gets its own message back from the POST, and
            // a reconnect can replay, so appending blindly would double bubbles.
            if (old.some((m) => m.id === message.id)) {
              return old.map((m) => (m.id === message.id ? message : m));
            }
            return [...old, message];
          },
        );
        // The list needs a new preview, a bumped order and a fresh unread count — more
        // than is worth patching by hand, so let it refetch.
        queryClient.invalidateQueries({ queryKey: ['conversations'] });
        // A message arriving means the sender has stopped typing.
        clearTyping(conversationId);
        return;
      }

      if (event.type === 'read') {
        void queryClient.invalidateQueries({ queryKey: listKey, exact: true });
        // Ticks render from the receipts query, so refresh that for this thread rather
        // than trying to mutate per-message state in place.
        queryClient.invalidateQueries({
          queryKey: ['conversations', event.conversationId, 'receipts'],
        });
      }
    },
    [queryClient],
  );
}

/**
 * Expires stale typing indicators. Mount once, high up.
 *
 * Age-based rather than driven by a "stopped" frame, because that frame is the one that
 * gets dropped — and then the indicator never clears.
 */
export function useTypingExpiry(): void {
  useEffect(() => {
    const t = setInterval(() => {
      useChatTypingStore.getState().expireBefore(Date.now() - TYPING_EXPIRY_MS);
    }, 1000);
    return () => clearInterval(t);
  }, []);
}

/** A client-side uuidv7 for an outgoing message — time-ordered, so an optimistic
 *  bubble sorts into the right place before the server ever sees it. */
export function newMessageId(): string {
  return uuidv7();
}
