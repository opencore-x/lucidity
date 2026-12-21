import * as React from 'react';
import type { AskMessage } from './useLucidAsk';
import { outboxRowId, outboxRows } from '@/lib/outbox';
import { getSharedRoomClient } from '@/lib/roomClient';
import { keepEditedCodeDraft, useComputerDraftStore } from '@/stores/computerDraftStore';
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
  const progress = useOutboxStore((state) => state.progress);
  const computerId = useComputerStore(state => state.presence?.computer?.id);
  const draftAccount = useComputerDraftStore(state => state.account);
  const draft = useComputerDraftStore(state => state.drafts[draftKey]);
  const recoveryKey = JSON.stringify(['queued-code-edit', computerId, draftKey]);
  const recovery = useComputerDraftStore(state => state.drafts[recoveryKey]);
  const editing = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (!voiceOpen && computerId && draftAccount && recovery && draftAccount === useOutboxStore.getState().account)
      useComputerDraftStore.getState().restoreCodeDraft(draftKey, recoveryKey);
  }, [computerId, draftAccount, draft, draftKey, recovery, recoveryKey, voiceOpen]);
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
      const item = await outbox.takeUnsent(id, draftKey, computerId, canEdit);
      await keepEditedCodeDraft(account, recoveryKey, {
        text: item.text,
        codeReply: item.codeReply,
        images: item.images?.map((image) => ({ ...image, imageUpload: undefined })),
      });
      if (outbox.generation === useOutboxStore.getState().generation && computerId === useComputerStore.getState().presence?.computer?.id)
        requestAnimationFrame(focus);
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
