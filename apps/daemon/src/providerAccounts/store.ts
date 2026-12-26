import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ProviderAccountSchema, ProviderAccountsRoutingSchema, providerAccountTarget,
  type ProviderAccount, type ProviderAccountsRouting } from '@lucidity/shared';

type Provider = ProviderAccount['provider'];
const RecordSchema = ProviderAccountSchema.extend({
  directory: z.string().optional(), identityKey: z.string().optional(), workspaceId: z.string().min(1).optional(),
});
type AccountRecord = z.infer<typeof RecordSchema>;
const StoreSchema = z.object({ revision: z.number().int().nonnegative(), accounts: z.array(RecordSchema), routing: ProviderAccountsRoutingSchema });
// A daemon that predates locks must reject this file instead of stripping the flag on its next save.
const DiskSchema = z.union([
  StoreSchema.strict(),
  StoreSchema.omit({ routing: true }).extend({ protectedRouting: ProviderAccountsRoutingSchema }).strict()
    .refine(data => data.protectedRouting.rules.some(rule => rule.exclusive))
    .transform(({ protectedRouting, ...data }) => ({ ...data, routing: protectedRouting })),
]);
export type VerifiedIdentity = { key: string; label: string; plan?: string; workspaceId?: string; displayKey?: string };
export function matchesIdentity(account: AccountRecord, identity: VerifiedIdentity) {
  if (account.workspaceId && account.workspaceId !== identity.workspaceId) return false;
  // A profile first checked without workspace routing has only email and workspace name.
  return !account.identityKey || account.identityKey === identity.key ||
    (!account.workspaceId && account.identityKey === identity.displayKey);
}
// The runtime recognizes policy failures by name without importing the daemon.
export class AccountPolicyError extends Error {
  override name = 'AccountPolicyError';
}

export class CodexWorkspaceUnverified extends AccountPolicyError {}

export function repositoryFromOrigin(remote: string, exclusive: boolean) {
  if (exclusive && !/^(?:https?:\/\/|ssh:\/\/git@|git@[^:]+:)/.test(remote))
    throw new AccountPolicyError('An exclusive assignment requires a remote Git origin.');
  return providerAccountTarget(remote, 'repository');
}

export class ProviderAccountStore {
  private listeners = new Set<() => void>();
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private data: z.infer<typeof StoreSchema>;
  private readonly file: string;
  constructor(private readonly root: string, private readonly currentDirectories: Partial<Record<Provider, string>> = {}) {
    this.file = join(root, 'accounts.json');
    this.data = existsSync(this.file) ? DiskSchema.parse(JSON.parse(readFileSync(this.file, 'utf8'))) : {
      revision: 0,
      accounts: (['claude', 'codex'] as const).map(provider => ({ id: 'current', provider, label: 'Current computer account', source: 'current', status: 'unknown' })),
      routing: { defaults: { claude: 'current', codex: 'current' }, rules: [] },
    };
    this.validateLocks(this.data);
  }
  view() {
    return { revision: this.data.revision, accounts: this.data.accounts.map(({ directory: _directory, identityKey: _identityKey, workspaceId: _workspaceId, ...account }) => ({ ...account })), routing: structuredClone(this.data.routing) };
  }
  get(provider: Provider, id: string): AccountRecord {
    const account = this.data.accounts.find(a => a.provider === provider && a.id === id);
    if (!account) throw new AccountPolicyError('This provider account was removed. Choose an account in AI providers.');
    return { ...account };
  }
  directory(provider: Provider, id: string) {
    const account = this.get(provider, id);
    return account.directory ?? this.currentDirectories[provider] ?? join(homedir(), provider === 'claude' ? '.claude' : '.codex');
  }
  add(provider: Provider, label: string, directory?: string) {
    const id = randomUUID();
    let path: string;
    if (directory) {
      const expanded = directory.startsWith('~/') ? join(homedir(), directory.slice(2)) : directory;
      if (!isAbsolute(expanded)) throw new Error('Choose an absolute profile folder on the paired computer.');
      path = realpathSync(expanded);
      if (!statSync(path).isDirectory()) throw new Error('Choose a profile folder.');
    } else {
      path = join(this.root, provider, id);
      mkdirSync(path, { recursive: true, mode: 0o700 });
    }
    if (this.data.accounts.some(a => a.provider === provider && canonical(this.directory(provider, a.id)) === canonical(path)))
      throw new Error('This profile is already connected.');
    const account: AccountRecord = { id, provider, label, source: directory ? 'existing' : 'managed', status: 'unknown', directory: path };
    this.save({ ...this.data, accounts: [...this.data.accounts, account] });
    return account;
  }
  rename(provider: Provider, id: string, label: string) { this.patch(provider, id, { label }); }
  remove(provider: Provider, id: string) {
    this.get(provider, id);
    if (id === 'current') throw new Error('The current computer profile cannot be removed.');
    if (this.data.routing.defaults[provider] === id || this.data.routing.rules.some(r => r.provider === provider && r.accountId === id))
      throw new Error('Change this account’s defaults and repository assignments before removing it.');
    // Disconnect only. Native credentials and history belong to the user.
    this.save({ ...this.data, accounts: this.data.accounts.filter(a => a.provider !== provider || a.id !== id) });
  }
  verified(provider: Provider, id: string, identityKey: string, identity: string, plan?: string, workspaceId?: string, displayKey?: string) {
    const old = this.get(provider, id);
    if (provider === 'codex') this.assertCodexIdentity(id, workspaceId, !!old.workspaceId);
    if (!matchesIdentity(old, { key: identityKey, label: identity, workspaceId, displayKey }))
      throw new AccountPolicyError('This profile is signed into a different account. Reconnect the original account or add a separate profile.');
    this.patch(provider, id, { identityKey, identity, plan, status: 'signed-in', ...(workspaceId && { workspaceId }) });
  }
  assertCodexIdentity(id: string, workspaceId: string | undefined, requireOriginal = false) {
    const locks = this.data.routing.rules.filter(rule => rule.exclusive);
    if (!locks.length && !requireOriginal) return;
    const account = this.get('codex', id);
    if (!workspaceId?.trim() || workspaceId !== workspaceId.trim())
      throw new CodexWorkspaceUnverified('Codex did not report a usable workspace. Check this profile in AI providers, then try again.');
    if (account.workspaceId && account.workspaceId !== workspaceId)
      throw new AccountPolicyError('This Codex profile is signed into a different workspace. Switch back to the original workspace before continuing.');
    if (locks.some(lock => lock.accountId !== id && this.get('codex', lock.accountId).workspaceId === workspaceId))
      throw new AccountPolicyError('This Codex workspace is already exclusive to another profile.');
  }
  unavailable(provider: Provider, id: string, status: 'sign-in-needed' | 'unknown' = 'sign-in-needed') { this.patch(provider, id, { status }); }
  route(revision: number, routing: ProviderAccountsRouting, verifiedLocks?: ReadonlyMap<string, VerifiedIdentity>) {
    if (revision !== this.data.revision) throw new Error('Accounts changed on another device. Reload before saving.');
    routing = ProviderAccountsRoutingSchema.parse(routing);
    for (const provider of ['claude', 'codex'] as const) this.get(provider, routing.defaults[provider]);
    const seen = new Set<string>();
    for (const rule of routing.rules) {
      this.get(rule.provider, rule.accountId);
      rule.target = providerAccountTarget(rule.target, rule.scope);
      const key = `${rule.provider}:${rule.scope}:${rule.target}`;
      if (seen.has(key)) throw new Error('An assignment already exists for this provider and target.');
      seen.add(key);
    }
    const before = this.data.routing.rules.filter(rule => rule.exclusive);
    const after = routing.rules.filter(rule => rule.exclusive);
    const added = after.filter(rule => !before.some(old => old.accountId === rule.accountId && old.target === rule.target));
    if (!verifiedLocks && (added.length || before.length !== after.length))
      throw new AccountPolicyError('Manage exclusive assignments with an updated Lucidity client.');
    const accounts = this.data.accounts.map(account => {
      if (account.provider !== 'codex' || !added.some(rule => rule.accountId === account.id)) return account;
      const verified = verifiedLocks?.get(account.id);
      if (!verified?.workspaceId?.trim() || !matchesIdentity(account, verified))
        throw new AccountPolicyError('Verify the original Codex workspace before making this assignment exclusive.');
      return { ...account, status: 'signed-in' as const, identityKey: verified.key, identity: verified.label,
        plan: verified.plan, workspaceId: verified.workspaceId };
    });
    this.save({ ...this.data, accounts, routing });
  }
  private validateLocks({ accounts, routing }: z.infer<typeof StoreSchema>) {
    for (const lock of routing.rules.filter(rule => rule.exclusive)) {
      const account = accounts.find(a => a.provider === 'codex' && a.id === lock.accountId);
      if (!account?.workspaceId?.trim() || !account.identityKey || providerAccountTarget(lock.target, 'organization') !== lock.target)
        throw new AccountPolicyError('An exclusive assignment is missing its verified account or organization.');
      if (accounts.some(a => a.provider === 'codex' && a.id !== account.id && a.workspaceId === account.workspaceId))
        throw new AccountPolicyError('Disconnect the duplicate Codex workspace before making this assignment exclusive.');
      if (routing.defaults.codex === lock.accountId)
        throw new AccountPolicyError('Choose another default Codex account before making this assignment exclusive.');
      for (const rule of routing.rules) {
        if (rule === lock) continue;
        const inside = rule.target === lock.target || rule.target.startsWith(lock.target + '/');
        const assigned = rule.provider === 'codex' && rule.accountId === lock.accountId;
        if (inside !== assigned || (inside && rule.exclusive))
          throw new AccountPolicyError('Resolve conflicting organization and repository assignments before saving.');
      }
    }
  }
  exclusiveAccountId(repository: string) {
    return this.data.routing.rules.find(rule => rule.exclusive && repository.startsWith(rule.target + '/'))?.accountId;
  }
  selection(provider: Provider, repository?: string, pinned?: string) {
    const locks = this.data.routing.rules.filter(rule => rule.exclusive);
    if (locks.length && repository) repository = providerAccountTarget(repository, 'repository');
    const required = repository && this.exclusiveAccountId(repository);
    if (required) {
      if (provider !== 'codex' || (pinned !== undefined && pinned !== required))
        throw new AccountPolicyError('This organization requires its exclusive Codex account. Start a new conversation with the assigned account.');
      return { account: this.get(provider, required), restricted: true };
    }
    const rules = this.data.routing.rules.filter(r => repository && (r.scope === 'repository' ? r.target === repository : repository.startsWith(r.target + '/')));
    const rule = rules.find(r => r.provider === provider && r.scope === 'repository') ?? rules.find(r => r.provider === provider);
    if (rules.length && !rule) throw new AccountPolicyError('This repository restricts AI accounts. Assign an account for this provider before continuing.');
    if (rule && pinned && pinned !== rule.accountId)
      throw new AccountPolicyError('This conversation’s account differs from the repository assignment. Start a new conversation with the assigned account.');
    const id = pinned ?? rule?.accountId ?? this.data.routing.defaults[provider];
    if (locks.some(lock => lock.provider === provider && lock.accountId === id))
      throw new AccountPolicyError('This account can only run in its exclusive organization.');
    return { account: this.get(provider, id), restricted: rules.length > 0 };
  }
  repository(cwd?: string, options?: { requireRemote: true }) {
    if (!cwd || (!options?.requireRemote && !this.data.routing.rules.length)) return undefined;
    let root: string;
    try { root = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
    catch (error) {
      if (/not a git repository/i.test(String((error as { stderr?: unknown }).stderr))) return undefined;
      throw new AccountPolicyError('Cannot identify this working directory for account routing. Choose a repository with a configured Git remote.'); }
    try {
      const remote = execFileSync('git', ['-C', root, 'remote', 'get-url', '--all', 'origin'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      return repositoryFromOrigin(remote, options?.requireRemote || this.data.routing.rules.some(rule => rule.exclusive));
    } catch { throw new AccountPolicyError('Cannot identify this repository’s origin for account routing. Configure its Git remote before continuing.'); }
  }
  private patch(provider: Provider, id: string, patch: Partial<AccountRecord>) {
    this.get(provider, id);
    const old = this.get(provider, id);
    if (Object.entries(patch).every(([key, value]) => old[key as keyof AccountRecord] === value)) return;
    this.save({ ...this.data, accounts: this.data.accounts.map(a => a.provider === provider && a.id === id ? { ...a, ...patch } : a) });
  }
  private save(next: typeof this.data) {
    next = StoreSchema.parse({ ...next, revision: this.data.revision + 1 });
    this.validateLocks(next);
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const temp = this.file + '.' + randomUUID();
    const { routing, ...rest } = next;
    const disk = routing.rules.some(rule => rule.exclusive) ? { ...rest, protectedRouting: routing } : next;
    writeFileSync(temp, JSON.stringify(disk, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(temp, this.file);
    this.data = next;
    for (const listener of this.listeners) listener();
  }
}
function canonical(path: string) { try { return realpathSync(path); } catch { return resolve(path); } }
