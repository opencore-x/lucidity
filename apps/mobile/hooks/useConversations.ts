import { useCallback, useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { uuidv7 } from 'uuidv7';
import { conversationsApi } from '@/api/social';
import type { ChatEvent } from '@/lib/roomClient';
import type { ConversationSummary, MessageWithAuthor } from '@lucidity/shared';

const listKey = ['conversations'] as const;
const threadKey = (id: string) => ['conversations', id, 'messages'] as const;

export function useConversations() {
  return useQuery({ queryKey: listKey, queryFn: conversationsApi.list });
}

export function useTotalUnread(): number {
  const { data } = useConversations();
  return data?.reduce((n, c) => n + (c.unreadCount ?? 0), 0) ?? 0;
}

export function useMessages(conversationId: string | undefined) {
  return useQuery({
    queryKey: threadKey(conversationId ?? ''),
    queryFn: () => conversationsApi.messages(conversationId!),
    enabled: !!conversationId,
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
export function useSendMessage(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ content, id }: { content: string; id: string }) =>
      conversationsApi.send(conversationId, content, id),

    onMutate: async ({ content, id }) => {
      await queryClient.cancelQueries({ queryKey: threadKey(conversationId) });
      const previous = queryClient.getQueryData<MessageWithAuthor[]>(
        threadKey(conversationId),
      );

      // `pending: true` marks it un-acked so the UI can show a clock rather than a
      // tick. It isn't part of the server shape, which is why it's stripped on success.
      const optimistic = {
        id,
        conversationId,
        senderUserId: 'me',
        senderKind: 'human' as const,
        content,
        createdAt: new Date(),
        authorHandle: null,
        authorName: 'You',
        authorAvatarUrl: null,
        pending: true,
      } as MessageWithAuthor & { pending: boolean };

      queryClient.setQueryData<MessageWithAuthor[]>(
        threadKey(conversationId),
        (old) => [...(old ?? []), optimistic],
      );
      return { previous };
    },

    onSuccess: (saved) => {
      // Replace by id — same id, so this is an in-place upgrade of the optimistic row
      // rather than an append. The server's copy has the real sender and timestamp.
      queryClient.setQueryData<MessageWithAuthor[]>(
        threadKey(conversationId),
        (old) => old?.map((m) => (m.id === saved.id ? { ...saved } : m)),
      );
      queryClient.invalidateQueries({ queryKey: listKey });
    },

    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(threadKey(conversationId), context.previous);
      }
    },
  });
}

export function useMarkRead(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (upTo?: string) => conversationsApi.markRead(conversationId, upTo),
    onMutate: async () => {
      // Zero the badge immediately. A count that lingers after you've opened the
      // thread reads as broken even though the server will agree a moment later.
      await queryClient.cancelQueries({ queryKey: listKey });
      const previous = queryClient.getQueryData<ConversationSummary[]>(listKey);
      queryClient.setQueryData<ConversationSummary[]>(listKey, (old) =>
        old?.map((c) =>
          c.id === conversationId ? { ...c, unreadCount: 0 } : c,
        ),
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(listKey, context.previous);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: listKey });
    },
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
 *  than the sender's throttle so a continuously-typing peer never flickers. */
const TYPING_EXPIRY_MS = 5000;

/**
 * Applies server-pushed chat frames to the React Query cache.
 *
 * Call once, high up (alongside the room provider). Returns the set of conversation
 * ids someone is currently typing in.
 *
 * Everything here is cache reconciliation, never a source of truth — each handler is
 * written so that dropping the frame entirely leaves the app correct-but-stale, which
 * is what makes a flaky socket a latency problem rather than a correctness one.
 */
export function useChatEventSink() {
  const queryClient = useQueryClient();
  const [typingIn, setTypingIn] = useState<Record<string, number>>({});

  // Expire stale indicators. Driven by a timer rather than a "stopped" frame because a
  // stopped frame can be the one that gets dropped, and then the indicator sticks
  // forever — the failure everyone has seen in some chat app.
  useEffect(() => {
    if (Object.keys(typingIn).length === 0) return;
    const t = setInterval(() => {
      const cutoff = Date.now() - TYPING_EXPIRY_MS;
      setTypingIn((prev) => {
        const next = Object.fromEntries(
          Object.entries(prev).filter(([, at]) => at > cutoff),
        );
        return Object.keys(next).length === Object.keys(prev).length
          ? prev
          : next;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [typingIn]);

  const onChatEvent = useCallback(
    (event: ChatEvent) => {
      if (event.type === 'typing') {
        setTypingIn((prev) => ({ ...prev, [event.conversationId]: Date.now() }));
        return;
      }

      if (event.type === 'message') {
        const { conversationId, message } = event;
        queryClient.setQueryData<MessageWithAuthor[]>(
          threadKey(conversationId),
          (old) => {
            if (!old) return old; // thread not loaded — its own fetch will include this
            // Dedup by id. The sender also gets its own message back from the POST, and
            // a reconnect can replay, so append-blindly would double bubbles.
            if (old.some((m) => m.id === message.id)) {
              return old.map((m) => (m.id === message.id ? message : m));
            }
            return [...old, message];
          },
        );
        // The list needs a new preview, a bumped order and a fresh unread count —
        // more than is worth patching by hand, so let it refetch.
        queryClient.invalidateQueries({ queryKey: ['conversations'] });
        // A message arriving means the sender isn't typing any more.
        setTypingIn((prev) => {
          if (!(conversationId in prev)) return prev;
          const { [conversationId]: _drop, ...rest } = prev;
          return rest;
        });
        return;
      }

      if (event.type === 'read') {
        // Ticks are rendered from the receipts query, so just refresh it for this
        // thread rather than trying to mutate per-message state in place.
        queryClient.invalidateQueries({
          queryKey: ['conversations', event.conversationId, 'receipts'],
        });
      }
    },
    [queryClient],
  );

  return {
    onChatEvent,
    typingConversationIds: new Set(Object.keys(typingIn)),
  };
}

/** A client-side uuidv7 for an outgoing message — time-ordered, so an optimistic
 *  bubble sorts into the right place before the server ever sees it. */
export function newMessageId(): string {
  return uuidv7();
}
