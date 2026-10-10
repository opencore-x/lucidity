import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerStore } from '@/stores/computerStore';
import { useComputerDraftStore } from '@/stores/computerDraftStore';
import { useWorktreesState } from '@/hooks/useWorktreesContext';
import { useLucid } from '@/hooks/useLucidAsk';

export function useRunReview() {
  const { id, repoId, workerId } = useLocalSearchParams<{
    id: string;
    repoId: string;
    workerId?: string;
  }>();
  const computerId = useComputerStore((state) => state.presence?.computer?.id);
  const connected = useComputerStore(
    (state) => state.status === 'open' && !!state.presence?.daemonConnected,
  );
  const account = useComputerDraftStore((state) => state.account);
  const hydrated = useComputerDraftStore((state) => state.hydrated);
  const key = `recovery:${computerId}:${id}`;
  const draft = useComputerDraftStore((state) => state.drafts[key]?.text ?? '');
  const sameScope = () =>
    useComputerDraftStore.getState().account === account &&
    useComputerStore.getState().account === account &&
    useComputerStore.getState().presence?.computer?.id === computerId;
  const setDraft = (text: string) => {
    if (sameScope()) useComputerDraftStore.getState().put(key, { text });
  };
  const worktrees = useWorktreesState();
  const { prepareMainCheckout } = useLucid();
  const cache = useQueryClient();
  const queryKey = ['run-review', account, computerId, id, repoId, workerId];
  const query = useQuery({
    queryKey,
    enabled: connected && !!account && !!computerId && !!id && !!repoId,
    retry: false,
    queryFn: async () => {
      const client = getSharedRoomClient();
      if (!client || !sameScope())
        throw new Error('Connect your computer to review this turn.');
      const snapshot = await client.workspaces({
        action: 'inspect-run',
        requestId: id,
        repoId,
        workerId,
        checkout: !workerId,
      });
      if (!snapshot.review)
        throw new Error(
          'Update Lucidity on your computer to review interrupted turns.',
        );
      return snapshot.review;
    },
  });
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string>();
  const submitting = React.useRef(false);
  const continueRun = async (instruction: string) => {
    if (submitting.current || !query.data) return;
    submitting.current = true;
    setSaving(true);
    setSaveError(undefined);
    setDraft(instruction);
    try {
      const client = getSharedRoomClient();
      if (!client || !connected || !sameScope())
        throw new Error(
          'Connect your computer before continuing. Your instruction is saved.',
        );
      const result = await client.workspaces({
        action: 'continue-run',
        requestId: id,
        reviewId: query.data.reviewId,
        repoId,
        workerId,
        checkout: !workerId,
        instruction,
      });
      if (!result.review?.continuedAt)
        throw new Error(
          'The continuation was not confirmed. Refresh before retrying.',
        );
      if (!sameScope()) return;
      cache.setQueryData(queryKey, result.review);
      if (useComputerDraftStore.getState().account === account) setDraft('');
      if (workerId) await worktrees.loadWorker(workerId);
      else await prepareMainCheckout(repoId);
    } catch (error) {
      if (sameScope())
        setSaveError(error instanceof Error ? error.message : String(error));
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };
  return {
    ...query,
    connected,
    draft,
    setDraft,
    hydrated,
    saving,
    saveError,
    continueRun,
  };
}
