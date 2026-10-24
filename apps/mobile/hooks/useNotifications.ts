import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { notificationsApi } from '@/api/notifications';

const feedKey = ['notifications'] as const;
const unreadKey = ['notifications', 'unread'] as const;

export function useNotifications() {
  return useQuery({ queryKey: feedKey, queryFn: () => notificationsApi.list() });
}

/**
 * The badge. Polls on a slow interval rather than pushing, because push is
 * blocked on the Apple account (#405) and a number that is a minute stale is
 * still a number — the alternative is a badge that only updates when you happen
 * to open the screen it is telling you to open.
 */
export function useUnreadCount() {
  return useQuery({
    queryKey: unreadKey,
    queryFn: notificationsApi.unread,
    refetchInterval: 60_000,
    select: (d) => d.unread,
  });
}

export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (ids?: string[]) => notificationsApi.markRead(ids),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: feedKey });
      queryClient.invalidateQueries({ queryKey: unreadKey });
    },
  });
}

export function useDeleteNotification() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => notificationsApi.delete(id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: feedKey });
      queryClient.invalidateQueries({ queryKey: unreadKey });
    },
  });
}

export function useMarkCommentRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: notificationsApi.markCommentRead,
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: feedKey }); },
  });
}

export function useMarkUnread() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: notificationsApi.markUnread,
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: feedKey }); },
  });
}
