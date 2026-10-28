import type { QueryClient } from '@tanstack/react-query';
import {
  WorkspaceModelPreferencesSchema,
  type AgentCommandContext,
  type ComputerProvider,
  type WorkspaceModelPreferences,
} from '@lucidity/shared';
import type { LucidRoomClient } from './roomClient';

type Client = Pick<LucidRoomClient, 'workspaces'>;
export function workspaceModelKey(
  account: string | null,
  computer: string | undefined,
  context: AgentCommandContext | undefined,
  provider: ComputerProvider,
) {
  return [
    'workspace-models',
    account,
    computer,
    context?.repoId,
    context?.workerId ?? context?.mode ?? 'worktree',
    provider,
  ] as const;
}
function command(context: AgentCommandContext, provider: ComputerProvider) {
  return {
    repoId: context.repoId,
    workerId: context.workerId,
    checkout: !context.workerId && context.mode === 'in-place',
    provider,
  };
}
export async function loadWorkspaceModels(
  client: Client,
  context: AgentCommandContext,
  provider: ComputerProvider,
) {
  const result = await client.workspaces({
    action: 'model-settings',
    ...command(context, provider),
  });
  if (result.modelPreferences === undefined)
    throw new Error(
      'Update Lucidity on your computer to use conversation model settings.',
    );
  if (result.modelPreferences === null) return null;
  const preferences = WorkspaceModelPreferencesSchema.parse(
    result.modelPreferences,
  );
  if (preferences.provider !== provider)
    throw new Error(
      'The computer returned model settings for another provider.',
    );
  return preferences;
}
export async function saveWorkspaceModels(
  queryClient: QueryClient,
  key: ReturnType<typeof workspaceModelKey>,
  client: Client,
  context: AgentCommandContext,
  preferences: WorkspaceModelPreferences,
) {
  // Discard an older read before accepting this confirmed write. Keep its original scope even
  // if the sheet closes, the selected worktree changes, or another account signs in meanwhile.
  await queryClient.cancelQueries({ queryKey: key, exact: true });
  const result = await client.workspaces({
    action: 'save-model-settings',
    ...command(context, preferences.provider),
    modelPreferences: preferences,
  });
  const saved = WorkspaceModelPreferencesSchema.parse(result.modelPreferences);
  if (saved.provider !== preferences.provider)
    throw new Error(
      'The computer returned model settings for another provider.',
    );
  await queryClient.cancelQueries({ queryKey: key, exact: true });
  queryClient.setQueryData(key, saved);
  return saved;
}
