import { decodeSession } from '@lucidity/runtime';
import { AccountUsageResultSchema, type AccountUsageQuery, type AccountUsageResult,
  type AiUsage, type ProviderAccount, type UsageAccountKey } from '@lucidity/shared';
import type { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import type { AccountDriver } from './service.js';
import type { ProviderAccountStore } from './store.js';

type Provider = ProviderAccount['provider'];
type Dependencies = {
  store: ProviderAccountStore;
  workspaces: Pick<WorkspaceRegistry, 'editorWorkspace' | 'resume'>;
  driver: Pick<AccountDriver, 'check'>;
  signingIn(provider: Provider, id: string): boolean;
  tokenOnly(id: string): boolean;
  read(provider: Provider, id: string): Promise<AiUsage>;
};
const same = (a: UsageAccountKey, b: UsageAccountKey) => a.id === b.id && a.provider === b.provider;

function resolve({ store, workspaces }: Dependencies, query: AccountUsageQuery) {
  const { repoId, workerId } = query;
  const { path } = workspaces.editorWorkspace({ repoId, workerId, checkout: !workerId });
  const resume = workspaces.resume({ id: '', prompt: '', repoId, workerId, mode: workerId ? 'worktree' : 'in-place' });
  const session = resume ? decodeSession(resume) : undefined;
  const repository = store.repository(path);
  const { routing, accounts } = store.view();
  if (routing.rules.length && !repository) throw new Error('Unknown repository');
  const locks = routing.rules.filter(rule => 'exclusive' in rule && rule.exclusive === true);
  const lock = locks.find(rule => repository?.startsWith(rule.target + '/'));
  const provider = lock?.provider ?? session?.provider ?? query.provider;
  const pinned = lock?.accountId ?? (session && (session.accountId ?? 'current'));
  const selected = store.selection(provider, repository, pinned).account;
  const reserved = (a: ProviderAccount) => locks.some(r => r.accountId === a.id && r.provider === a.provider);
  if (!lock && reserved(selected)) throw new Error('Restricted account');
  const describe = ({ id, provider, label }: ProviderAccount) =>
    ({ id, provider, label, isDefault: routing.defaults[provider] === id });
  const active = describe(selected);
  const others = lock ? [] : accounts.filter(a => !same(a, active) && !reserved(a)).map(describe);
  const target = query.inspect ?? active;
  if (![active, ...others].some(a => same(a, target))) throw new Error('Account unavailable');
  return { active, others, required: !!lock, target: { provider: target.provider, id: target.id } };
}

// Never run a login or token validation prompt while inspecting usage. A fresh
// account lookup is read-only and does not bind a previously unknown identity.
export async function accountUsage(deps: Dependencies, query: AccountUsageQuery): Promise<AccountUsageResult> {
  const initial = resolve(deps, query);
  const { provider, id } = initial.target;
  const check = async () => {
    const profile = deps.store.get(provider, id);
    if (deps.signingIn(provider, id) || (provider === 'claude' && deps.tokenOnly(id))) return;
    const identity = await deps.driver.check(provider, deps.store.directory(provider, id), id === 'current').catch(() => undefined);
    if (identity === null) return null;
    if (!identity || (profile.identityKey && profile.identityKey !== identity.key) ||
        (!profile.identityKey && (id !== 'current' || initial.required))) return;
    if (provider === 'codex' && deps.store.view().routing.rules.some(r => 'exclusive' in r && r.exclusive)) {
      // Older stores cannot prove that another profile isn't an alias of a locked workspace.
      if (!('assertCodexIdentity' in deps.store) || typeof deps.store.assertCodexIdentity !== 'function' ||
          !('workspaceId' in identity) || typeof identity.workspaceId !== 'string') return;
      try { deps.store.assertCodexIdentity(id, identity.workspaceId); } catch { return; }
    }
    return identity.key;
  };
  const revalidate = () => {
    const { active, others, required, target } = resolve(deps, query);
    if (!same(initial.active, active) || !same(initial.target, target) || initial.required !== required)
      throw new Error('Account routing changed');
    return { active, others, required };
  };
  const finish = (reading: AccountUsageResult['reading']) =>
    AccountUsageResultSchema.parse({ ...revalidate(), reading });
  const key = await check();
  if (!key || deps.signingIn(provider, id))
    return finish({ provider, id, state: key === null ? 'signed-out' : 'unverified' });
  revalidate();
  const data = await deps.read(provider, id).catch(() => undefined);
  const current = await check();
  if (current !== key || deps.signingIn(provider, id))
    return finish({ provider, id, state: current === null ? 'signed-out' : 'unverified' });
  return finish(data?.status === 'available' && data.provider === provider
    ? { provider, id, state: 'available', data } : { provider, id, state: 'unavailable' });
}
