import { providerAccountTarget, type ProviderAccountRule, type ProviderAccountsView } from '@lucidity/shared';

export interface ExclusiveAccount {
  state: 'ready' | 'signed-out' | 'unverified' | 'repository-unknown' | 'checking' | 'unavailable';
  id?: string;
  label?: string;
}

// Keep login URLs, tokens, identity and other account metadata out of workspace snapshots.
export type AccountLocks = Map<string, ExclusiveAccount> | 'checking' | 'unavailable';
type Rule = ProviderAccountRule & { exclusive?: true };

export function accountLocks(view: ProviderAccountsView & { exclusiveSupported?: true }): AccountLocks {
  const locks = new Map<string, ExclusiveAccount>();
  for (const rule of view.routing.rules as Rule[]) {
    if (!rule.exclusive) continue;
    if (!view.exclusiveSupported || rule.provider !== 'codex' || rule.scope !== 'organization') return 'unavailable';
    const owner = providerAccountTarget(rule.target, 'organization');
    if (locks.has(owner)) return 'unavailable';
    const account = view.accounts.find(a => a.provider === 'codex' && a.id === rule.accountId);
    const pending = view.logins.some(l => l.provider === 'codex' && l.accountId === rule.accountId && l.state === 'waiting');
    locks.set(owner, {
      id: account?.id, label: account?.label,
      state: pending ? 'unverified' : account?.status === 'signed-in' ? 'ready'
        : account?.status === 'sign-in-needed' ? 'signed-out' : 'unverified',
    });
  }
  return locks;
}

export function exclusiveAccount(locks: AccountLocks, url?: string): ExclusiveAccount | undefined {
  if (typeof locks === 'string') return { state: locks };
  if (!locks.size) return;
  // Only use the computer's origin URL. A local folder name or repo ID is not an identity.
  if (url?.startsWith('https://')) {
    try {
      const target = providerAccountTarget(url, 'repository');
      return locks.get(target.slice(0, target.lastIndexOf('/')));
    } catch { /* No usable origin. */ }
  }
  return { state: 'repository-unknown' };
}
