import * as React from 'react';
import type { AskMessage } from './useLucidAsk';
import { outboxRowId, outboxRows, type OutboxEdit } from '@/lib/outbox';
import { getSharedRoomClient } from '@/lib/roomClient';
import { queuedCodeEditKey, transferQueuedCodeEdit } from '@/lib/queuedCodeEdit';
import { useComputerDraftStore } from '@/stores/computerDraftStore';
import { useComputerStore } from '@/stores/computerStore';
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
  const edits = useOutboxStore(state => state.edits);
  const outboxAccount = useOutboxStore(state => state.account);
  const outboxHydrated = useOutboxStore(state => state.hydrated);
  const progress = useOutboxStore((state) => state.progress);
  const computerId = useComputerStore(state => state.presence?.computer?.id);
  const draftAccount = useComputerDraftStore(state => state.account);
  const draftHydrated = useComputerDraftStore(state => state.hydrated);
  const draft = useComputerDraftStore(state => state.drafts[draftKey]);
  const recoveryKey = queuedCodeEditKey(computerId, draftKey);
  const recovery = useComputerDraftStore(state => state.drafts[recoveryKey]);
  const editing = React.useRef(new Set<string>());
  const transfers = React.useRef(new Map<string, Promise<boolean>>());
  const pendingEdit = edits.find(edit => edit.computerId === computerId && edit.editDraftKey === draftKey);
  const transfer = React.useCallback((edit: OutboxEdit, account: string, generation: number) => {
    const outbox = useOutboxStore.getState();
    const current = () => edit.computerId === computerId && edit.editDraftKey === draftKey &&
      outbox.account === account && useOutboxStore.getState().generation === generation &&
      useComputerDraftStore.getState().account === account && useComputerStore.getState().presence?.computer?.id === computerId;
    const token = JSON.stringify([account, generation, edit.id]);
    const existing = transfers.current.get(token);
    if (existing) return existing;
    const result = transferQueuedCodeEdit(edit, outbox, useComputerDraftStore.getState(), current)
      .finally(() => transfers.current.delete(token));
    transfers.current.set(token, result);
    return result;
  }, [computerId, draftKey]);
  React.useEffect(() => {
    if (!pendingEdit || !outboxAccount || outboxAccount !== draftAccount || !outboxHydrated || !draftHydrated) return;
    const { generation } = useOutboxStore.getState();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    const resume = async () => {
      if (stopped) return;
      if (await transfer(pendingEdit, outboxAccount, generation).catch(() => false)) return;
      if (!stopped && ++attempts < 3) timer = setTimeout(() => void resume(), 5_000);
    };
    void resume();
    return () => { stopped = true; clearTimeout(timer); };
  }, [draftAccount, draftHydrated, outboxAccount, outboxHydrated, pendingEdit, transfer]);
  React.useEffect(() => {
    const outbox = useOutboxStore.getState();
    const drafts = useComputerDraftStore.getState();
    if (!voiceOpen && computerId && computerId === useComputerStore.getState().presence?.computer?.id &&
      draftAccount && draftAccount === drafts.account && draftAccount === outbox.account && outbox.hydrated && recovery &&
      !outbox.edits.some(edit => edit.computerId === computerId && edit.editDraftKey === draftKey))
      drafts.restoreCodeDraft(draftKey, recoveryKey);
  }, [computerId, draftAccount, draft, draftKey, outboxHydrated, pendingEdit, recovery, recoveryKey, voiceOpen]);
  const rows = React.useMemo(
    () => outboxRows(items.filter((item) => item.key === draftKey && item.computerId === computerId), progress, messages),
    [items, progress, messages, draftKey, computerId]
  );
  if (!rows.length) return { messages, onDrop: drop, onEdit: drop ? edit : undefined };

  const saved = (id: string) => {
    const item = useOutboxStore.getState().items.find((entry) => entry.id === id);
    if (!item || item.key !== draftKey || item.computerId !== computerId) throw new Error('This message is no longer queued.');
    return item;
  };
  /** The computer may have an unconfirmed message. Ask it to drop its copy too. */
  const withdraw = async (id: string) => {
    const item = saved(id);
    const generation = useOutboxStore.getState().generation;
    const client = getSharedRoomClient();
    await useOutboxStore.getState().remove(id);
    if (useOutboxStore.getState().generation !== generation)
      throw new Error('Your sign-in changed. Check the original conversation.');
    if (item.sent && client === getSharedRoomClient() && client?.getComputerPresence()?.computer?.id === item.computerId)
      void client.controlQueued(id, 'cancel').catch(() => {});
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
    const outbox = useOutboxStore.getState();
    const { account } = outbox;
    const canEdit = () => {
      const drafts = useComputerDraftStore.getState();
      const current = drafts.drafts[draftKey];
      return drafts.hydrated && drafts.account === account && !voiceOpen &&
        !current?.text && !current?.images?.length && !current?.codeReply && !drafts.drafts[recoveryKey] &&
        useComputerStore.getState().presence?.computer?.id === computerId;
    };
    if (!account || !computerId || editing.current.has(recoveryKey) || !canEdit())
      throw new Error('Send or clear your current draft before editing a queued message.');
    editing.current.add(recoveryKey);
    try {
      const entry = await outbox.takeUnsent(id, draftKey, computerId, canEdit);
      if (await transfer(entry, account, outbox.generation) && outbox.generation === useOutboxStore.getState().generation &&
        computerId === useComputerStore.getState().presence?.computer?.id) requestAnimationFrame(focus);
    } finally {
      editing.current.delete(recoveryKey);
    }
  };
  const onRetry: Action = async (rowId) => {
    const id = outboxRowId(rowId);
    if (id) {
      saved(id);
      await useOutboxStore.getState().patch(id, { failed: false, note: undefined });
    }
  };
  return { messages: [...messages, ...rows], onDrop, onEdit, onRetry };
}
