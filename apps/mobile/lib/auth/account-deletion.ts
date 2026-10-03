export type DeletedAccount = { clerkId: string; userId: string };
export type DeletionMarker = DeletedAccount & { pending?: boolean };

const deletedAccounts = new Map<string, DeletedAccount>();
export function blockDeletedAccountWrites(account: DeletedAccount) {
  deletedAccounts.set(account.clerkId, account);
}
export function accountWritesBlocked(scope: string): boolean {
  return [...deletedAccounts.values()].some((account) =>
    scopeBelongsToAccount(scope, account),
  );
}

// A lost POST response must be reconciled without sending another deletion.
export function deletionRecovery(
  status: number,
): 'accepted' | 'not-accepted' | 'sign-in-required' | 'retry' {
  if (status === 202) return 'accepted';
  if (status === 200) return 'not-accepted';
  if (status === 401 || status === 403) return 'sign-in-required';
  return 'retry';
}

export function matchesDeletionConfirmation(
  email: string | undefined,
  typed: string,
): boolean {
  return !!email && typed === email;
}

export function scopeBelongsToAccount(
  scope: string,
  account: DeletedAccount,
): boolean {
  const ids = [account.clerkId, account.userId];
  if (ids.includes(scope)) return true;
  try {
    const parts: unknown = JSON.parse(scope);
    if (Array.isArray(parts))
      return parts.some(
        (part) => typeof part === 'string' && ids.includes(part),
      );
  } catch {
    /* Some older caches used colon-delimited scopes. */
  }
  return scope.split(':').some((part) => ids.includes(part));
}

export function accountCacheFile(
  name: string,
  account: DeletedAccount,
): boolean {
  const globalFiles = [
    'lucid-sessions.json',
    'lucid-fleet.json',
    'lucid-chat-owner.json',
    'lucid-flight-recorder.json',
    'lucid-journal-queue.json',
  ];
  if (globalFiles.some((file) => name === file || name === file + '.tmp'))
    return true;
  for (const prefix of [
    'lucid-sessions-',
    'lucid-fleet-',
    'lucid-flight-recorder-',
    'card-studio-',
    'github-contributions-',
    'automations-',
    'computer-drafts-',
    'computer-config-',
    'computer-',
  ]) {
    if (!name.startsWith(prefix)) continue;
    try {
      const scope = decodeURIComponent(
        name.slice(prefix.length).replace(/\.json(?:\.tmp)?$/, ''),
      );
      return scopeBelongsToAccount(scope, account);
    } catch {
      return false;
    }
  }
  return false;
}

/** Retry only the unfinished cleanup; never re-send the destructive request. */
export async function finishAccountDeletion(steps: {
  persist(): Promise<void>;
  clearLocal(): Promise<void>;
  signOut(): Promise<void>;
  forget(): Promise<void>;
}) {
  await steps.persist();
  await steps.clearLocal();
  await steps.signOut();
  await steps.forget();
}
