import * as React from 'react';
import type { AskMessage } from './useLucidAsk';
import { outboxRowId, outboxRows } from '@/lib/outbox';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerDraftStore } from '@/stores/computerDraftStore';
import { useOutboxStore } from '@/stores/outboxStore';

type Action = (id: string) => Promise<void>;

/** The queue strip's view of a conversation: what the computer holds, then what the phone still has. */
export function useOutboxQueue({
  draftKey,
  messages,
  drop,
  edit,
  focus,
  voiceOpen,
}: {
  draftKey: string;
  messages: AskMessage[];
  drop?: Action;
  edit: Action;
  focus: () => void;
  voiceOpen?: boolean;
}) {
  const items = useOutboxStore((state) => state.items);
  const progress = useOutboxStore((state) => state.progress);
  const rows = React.useMemo(
    () => outboxRows(items.filter((item) => item.key === draftKey), progress, messages),
    [items, progress, messages, draftKey]
  );
  if (!rows.length) return { messages, onDrop: drop, onEdit: drop ? edit : undefined };

  const saved = (id: string) => {
    const item = useOutboxStore.getState().items.find((entry) => entry.id === id);
    if (!item) throw new Error('This message is no longer queued.');
    return item;
  };
  /** The computer may have an unconfirmed message. Ask it to drop its copy too. */
  const withdraw = (id: string) => {
    const unconfirmed = !!saved(id).sent;
    useOutboxStore.getState().remove(id);
    if (unconfirmed) void getSharedRoomClient()?.controlQueued(id, 'cancel').catch(() => {});
  };
  const onDrop: Action = async (rowId) => {
    const id = outboxRowId(rowId);
    if (id) return withdraw(id);
    if (!drop) throw new Error('This message is no longer queued.');
    return drop(rowId);
  };
  const onEdit: Action = async (rowId) => {
    const id = outboxRowId(rowId);
    if (!id) return edit(rowId);
    const drafts = useComputerDraftStore.getState();
    if (!drafts.hydrated) throw new Error('Wait for your drafts to load, then try again.');
    const current = drafts.drafts[draftKey];
    if (voiceOpen || current?.text || current?.images?.length || current?.codeReply)
      throw new Error('Send or clear your current draft before editing a queued message.');
    const item = saved(id);
    withdraw(id);
    drafts.put(draftKey, {
      text: item.text,
      codeReply: item.codeReply,
      images: item.images?.map((image) => ({ ...image, imageUpload: undefined })),
      restoredAt: Date.now(),
    });
    requestAnimationFrame(focus);
  };
  const onRetry: Action = async (rowId) => {
    const id = outboxRowId(rowId);
    if (id) useOutboxStore.getState().patch(id, { failed: false, note: undefined, sent: undefined });
  };
  return { messages: [...messages, ...rows], onDrop, onEdit, onRetry };
}
