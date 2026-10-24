import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { uuidv7 } from 'uuidv7';
import * as Clipboard from 'expo-clipboard';
import { SaveLucidFollowupSchema } from '@lucidity/shared';
import { followupsApi as api, type FollowupDetails } from '@/api/followups';
import { ApiError } from '@/api/client';
import { useMyUserId } from '@/hooks/useMe';
import { deviceTimeZone } from '@/lib/recurrenceDisplay';
import {
  followupDraft,
  followupSourceId,
  type FollowupDraft,
} from '@/lib/followupView';
import { ensureReminderDelivery } from '@/lib/notifications';
import { tasksApi } from '@/api/tasks';
import { useSheetStore } from '@/stores/sheetStore';

export function useFollowup() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const userId = useMyUserId(),
    router = useRouter(),
    cache = useQueryClient();
  const key = ['followup', userId, id];
  const draftKey = ['followup-draft', userId, id];
  const query = useQuery({
    queryKey: key,
    queryFn: () => api.get(id),
    enabled: !!userId && !!id,
  });
  // Keep unfinished edits across navigation and refresh, scoped to the signed-in account.
  const savedDraft = useQuery<FollowupDraft | null>({
    queryKey: draftKey,
    queryFn: () => null,
    enabled: false,
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  });
  const data =
    !query.isError && query.data?.followup.invokerId === userId
      ? query.data
      : undefined;
  const draft =
    savedDraft.data ??
    (data ? followupDraft(data.followup, deviceTimeZone()) : null);
  const [saving, setSaving] = useState(false),
    [error, setError] = useState<string | null>(null);
  const [reset, setReset] = useState(0);
  const [delivery, setDelivery] = useState<string | null>(null);
  const busy = useRef(false),
    command = useRef<{ key: string; id: string } | null>(null);
  const change = (patch: Partial<FollowupDraft>) => {
    if (draft && !busy.current)
      cache.setQueryData(draftKey, { ...draft, ...patch });
  };
  const commandId = (input: unknown) => {
    const value = JSON.stringify(input);
    if (command.current?.key !== value)
      command.current = { key: value, id: uuidv7() };
    return command.current.id;
  };
  const perform = async (action: () => Promise<FollowupDetails>) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      const result = await action();
      cache.setQueryData(key, result);
      cache.setQueryData(draftKey, null);
      setReset((value) => value + 1);
      void cache.invalidateQueries({ queryKey: ['followups', userId] });
    } catch (failure) {
      setError(
        failure instanceof ApiError && [400, 409].includes(failure.status)
          ? failure.message
          : 'Could not save. Your edits are kept. Check your connection and try again.',
      );
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  const source = data?.followup.source;
  const checkNotifications = async () => {
    try {
      const mode = await ensureReminderDelivery(true, true);
      setDelivery(
        mode === 'server'
          ? 'This device is registered for reminders.'
          : mode === 'denied'
            ? 'Enable notifications in system settings to receive reminders on this device.'
            : 'This device could not register for server reminders. Your reminder is saved; retry before it is due.',
      );
    } catch {
      setDelivery(
        'Could not register this device. Check your connection and try again.',
      );
    }
  };
  return {
    data,
    draft,
    saving,
    change,
    loading: query.isPending,
    editable:
      !!data &&
      data.followup.state !== 'unavailable' &&
      data.references.length > 0,
    error:
      error ??
      (query.isError
        ? 'Reminder unavailable. Check your connection and account, then refresh.'
        : null),
    delivery,
    checkNotifications,
    key: `${id}:${draft?.revision}:${reset}`,
    stale: !!draft && !!data && draft.revision !== data.followup.revision,
    refresh: () => {
      void query.refetch();
    },
    discard: () => {
      cache.setQueryData(draftKey, null);
      setReset((value) => value + 1);
    },
    selectSource: (value: string) => {
      const reference = data?.references.find(
        (item) => followupSourceId(item.source) === value,
      );
      if (reference) change({ source: reference.source, condition: null });
    },
    selectCondition: (value: string) =>
      change({
        condition: value.startsWith('reply:')
          ? { kind: 'reply', userId: value.slice(6) }
          : value === 'task_completed' && draft?.source?.kind === 'comment'
            ? { kind: 'task_completed', taskId: draft.source.taskId }
            : value === 'none'
              ? { kind: 'none' }
              : null,
      }),
    save: () => {
      if (!draft) return;
      const input = { ...draft, commandId: commandId(draft) };
      const parsed = SaveLucidFollowupSchema.safeParse(input);
      if (!parsed.success) {
        setError(
          'Choose the source, date, exact time and condition, and enter reminder text.',
        );
        return;
      }
      void perform(() => api.save(id, parsed.data));
    },
    action: (action: 'cancel' | 'resolve') => {
      if (!data) return;
      const input = { revision: data.followup.revision, action };
      void perform(() =>
        api.action(id, { ...input, commandId: commandId(input) }),
      );
    },
    openSource: async () => {
      if (!source) return;
      try {
        const latest = await api.get(id);
        if (!latest.followup.source || latest.followup.invokerId !== userId)
          throw new Error('unavailable');
        const destination = latest.followup.source;
        if (destination.kind === 'message')
          router.push({
            pathname: '/chat/[id]',
            params: {
              id: destination.conversationId,
              messageId: destination.messageId,
            },
          } as Href);
        else {
          const task = await tasksApi.get(destination.taskId);
          useSheetStore
            .getState()
            .openSheet(task, undefined, destination.commentId);
        }
      } catch {
        setError(
          'This source is unavailable. Refresh to check its current access.',
        );
      }
    },
    copyDraft: async () => {
      if (draft?.kind !== 'draft' || !draft.text) return;
      await Clipboard.setStringAsync(draft.text);
      setDelivery(
        'Draft copied. Review it in the conversation before sending.',
      );
    },
  };
}
