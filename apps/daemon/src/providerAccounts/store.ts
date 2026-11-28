import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ProviderAccountSchema, ProviderAccountsRoutingSchema, providerAccountTarget,
  type ProviderAccount, type ProviderAccountsRouting } from '@lucidity/shared';

type Provider = ProviderAccount['provider'];
const RecordSchema = ProviderAccountSchema.extend({ directory: z.string().optional(), identityKey: z.string().optional() });
type AccountRecord = z.infer<typeof RecordSchema>;
const StoreSchema = z.object({ revision: z.number().int().nonnegative(), accounts: z.array(RecordSchema), routing: ProviderAccountsRoutingSchema });
export class AccountPolicyError extends Error {}

export class ProviderAccountStore {
  private listeners = new Set<() => void>();
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  private data: z.infer<typeof StoreSchema>;
  private readonly file: string;
  constructor(private readonly root: string, private readonly currentDirectories: Partial<Record<Provider, string>> = {}) {
    this.file = join(root, 'accounts.json');
    this.data = existsSync(this.file) ? StoreSchema.parse(JSON.parse(readFileSync(this.file, 'utf8'))) : {
      revision: 0,
      accounts: (['claude', 'codex'] as const).map(provider => ({ id: 'current', provider, label: 'Current computer account', source: 'current', status: 'unknown' })),
      routing: { defaults: { claude: 'current', codex: 'current' }, rules: [] },
    };
  }
  view() {
    return { revision: this.data.revision, accounts: this.data.accounts.map(({ directory: _directory, identityKey: _identityKey, ...account }) => ({ ...account })), routing: structuredClone(this.data.routing) };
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
  verified(provider: Provider, id: string, identityKey: string, identity: string, plan?: string) {
    const old = this.get(provider, id);
    if (old.identityKey && old.identityKey !== identityKey)
      throw new AccountPolicyError('This profile is signed into a different account. Reconnect the original account or add a separate profile.');
    this.patch(provider, id, { identityKey, identity, plan, status: 'signed-in' });
  }
  unavailable(provider: Provider, id: string, status: 'sign-in-needed' | 'unknown' = 'sign-in-needed') { this.patch(provider, id, { status }); }
  route(revision: number, routing: ProviderAccountsRouting) {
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
    this.save({ ...this.data, routing });
  }
  selection(provider: Provider, repository?: string, pinned?: string) {
    const rules = this.data.routing.rules.filter(r => repository && (r.scope === 'repository' ? r.target === repository : repository.startsWith(r.target + '/')));
    const rule = rules.find(r => r.provider === provider && r.scope === 'repository') ?? rules.find(r => r.provider === provider);
    if (rules.length && !rule) throw new AccountPolicyError('This repository restricts AI accounts. Assign an account for this provider before continuing.');
    if (rule && pinned && pinned !== rule.accountId)
      throw new AccountPolicyError('This conversation’s account differs from the repository assignment. Start a new conversation with the assigned account.');
    const id = pinned ?? rule?.accountId ?? this.data.routing.defaults[provider];
    return { account: this.get(provider, id), restricted: rules.length > 0 };
  }
  repository(cwd?: string) {
    if (!cwd || !this.data.routing.rules.length) return undefined;
    let root: string;
    try { root = execFileSync('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'pipe'] }).trim(); }
    catch (error) {
      if (/not a git repository/i.test(String((error as { stderr?: unknown }).stderr))) return undefined;
      throw new AccountPolicyError('Cannot identify this working directory for account routing. Choose a repository with a configured Git remote.'); }
    try {
      const remote = execFileSync('git', ['-C', root, 'config', '--get', 'remote.origin.url'], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      return providerAccountTarget(remote, 'repository');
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
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const temp = this.file + '.' + randomUUID();
    writeFileSync(temp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    renameSync(temp, this.file);
    this.data = next;
    for (const listener of this.listeners) listener();
  }
}
function canonical(path: string) { try { return realpathSync(path); } catch { return resolve(path); } }
