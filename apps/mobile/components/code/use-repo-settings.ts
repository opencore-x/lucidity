import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import type { RepoPlaces, RepoSettings } from '@lucidity/shared';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerStore } from '@/stores/computerStore';

export interface RepoSettingsDraft {
  /** One file per line. */
  copy: string;
  setup: string;
  baseRef: string;
  archiveScript: string;
  archiveOnMerge: boolean;
  deleteBranchOnArchive: boolean;
}
const draftOf = (settings: RepoSettings): RepoSettingsDraft => ({
  copy: settings.copy.join('\n'),
  setup: settings.setup ?? '',
  baseRef: settings.baseRef ?? '',
  archiveScript: settings.archiveScript ?? '',
  archiveOnMerge: !!settings.archiveOnMerge,
  deleteBranchOnArchive: !!settings.deleteBranchOnArchive,
});
export const settingsOf = (draft: RepoSettingsDraft): RepoSettings => ({
  copy: draft.copy.split('\n').map((line) => line.trim()).filter(Boolean),
  ...(draft.setup.trim() ? { setup: draft.setup.trim() } : {}),
  ...(draft.baseRef.trim() ? { baseRef: draft.baseRef.trim() } : {}),
  ...(draft.archiveScript.trim() ? { archiveScript: draft.archiveScript.trim() } : {}),
  archiveOnMerge: draft.archiveOnMerge,
  deleteBranchOnArchive: draft.deleteBranchOnArchive,
});
export const sameSettings = (a: RepoSettingsDraft, b: RepoSettingsDraft) =>
  JSON.stringify(settingsOf(a)) === JSON.stringify(settingsOf(b));
/** What the copy list matches on the computer, as one line for under the field. */
export function copyMatchNote(places: RepoPlaces | undefined, saved: RepoSettingsDraft): string {
  if (!places || !settingsOf(saved).copy.length) return '';
  const found = places.copyMatches;
  return found.length
    ? ` Matches on your computer now: ${found.join(', ')}.`
    : ' Nothing on your computer matches yet.';
}

function room() {
  const client = getSharedRoomClient();
  if (!client) throw new Error('Connect your computer to change its repository settings.');
  const available = client.availability('repo-settings');
  if (!available.canSend) throw new Error(available.detail);
  return client;
}

export function useRepoSettings() {
  const { repoId } = useLocalSearchParams<{ repoId: string }>();
  const computerId = useComputerStore((state) => state.presence?.computer?.id);
  const connected = useComputerStore(
    (state) => state.status === 'open' && !!state.presence?.daemonConnected,
  );
  const cache = useQueryClient();
  const queryKey = ['repo-settings', computerId, repoId];
  const [places, setPlaces] = React.useState<RepoPlaces>();
  const query = useQuery({
    queryKey,
    enabled: connected && !!repoId,
    retry: false,
    queryFn: async () => {
      const snapshot = await room().workspaces({ action: 'settings', repoId });
      if (!snapshot.settings)
        throw new Error('Update Lucidity on your computer to set up worktrees.');
      setPlaces(snapshot.places);
      return draftOf(snapshot.settings);
    },
  });
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string>();
  const [savedAt, setSavedAt] = React.useState(0);
  /** Resolves to what the computer stored, or undefined when the save failed. */
  const save = async (draft: RepoSettingsDraft): Promise<RepoSettingsDraft | undefined> => {
    if (saving) return undefined;
    setSaving(true);
    setSaveError(undefined);
    try {
      const snapshot = await room().workspaces({
        action: 'save-settings',
        repoId,
        settings: settingsOf(draft),
      });
      if (!snapshot.settings)
        throw new Error('The computer did not confirm the change. Try again.');
      const stored = draftOf(snapshot.settings);
      setPlaces(snapshot.places);
      cache.setQueryData(queryKey, stored);
      setSavedAt(Date.now());
      return stored;
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
      return undefined;
    } finally {
      setSaving(false);
    }
  };
  return { ...query, repoId, places, connected, saving, saveError, saved: savedAt > 0, save };
}
