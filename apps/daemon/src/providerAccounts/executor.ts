import { AsyncLocalStorage } from 'node:async_hooks';
import type { AgentExecutor, AgentProvider, ExecutorRunInput, SteeringOptions, ProviderRunRef } from '@lucidity/runtime';
import { HealthAwareExecutor } from '@lucidity/runtime';
import { ProviderAccountStore, AccountPolicyError } from './store.js';
import type { ModelCatalog } from '../models/modelCatalog.js';
import type { AgentModelOption } from '@lucidity/shared';

/** Each profile owns its transport, retained sessions, health and credentials. */
export class AccountExecutor implements AgentExecutor {
  readonly strictResume = true;
  readonly name: string;
  private entries = new Map<string, HealthAwareExecutor>();
  private listeners = new Set<() => void>();
  private active = new Map<string, number>();
  private context = new AsyncLocalStorage<string>();
  private unsubscribe: () => void;
  constructor(private provider: AgentProvider, private store: ProviderAccountStore,
    private factory: (id: string) => HealthAwareExecutor,
    private verify: (id: string, signal?: AbortSignal) => Promise<void>, private signingIn: (id: string) => boolean,
    private catalog?: { cache: ModelCatalog; /** Applied to every read, so a changed default shows at once. */ decorate?: (models: AgentModelOption[]) => AgentModelOption[] }) {
    this.name = `${provider}-accounts`;
    this.unsubscribe = store.subscribe(() => { this.listeners.forEach(listener => listener()); this.warmModels(); });
  }
  bindInput(input: ExecutorRunInput) {
    const pinned = input.accountId ?? this.context.getStore();
    const selected = this.store.selection(this.provider, this.store.repository(input.cwd), pinned);
    return { ...input, accountId: selected.account.id };
  }
  allowsAutomaticFallback(input: ExecutorRunInput) {
    const selected = this.store.selection(this.provider, this.store.repository(input.cwd), input.accountId ?? this.context.getStore());
    return !selected.restricted && selected.account.id === 'current' && !input.resume;
  }
  private entry(id: string) {
    this.store.get(this.provider, id);
    let entry = this.entries.get(id);
    if (!entry) {
      entry = this.factory(id); this.entries.set(id, entry);
      entry.subscribe(() => this.listeners.forEach(listener => listener()));
    }
    return entry;
  }
  isActive(id: string) { return (this.active.get(id) ?? 0) > 0; }
  async reset(id: string) {
    if (this.isActive(id)) throw new AccountPolicyError('Wait for this account’s running work to finish.');
    await this.entries.get(id)?.dispose(); this.entries.delete(id);
    // A new sign-in or token changes what the account may use, so its list is read again now.
    if (this.catalog) void this.catalog.cache.refresh(this.catalog.cache.key(this.provider, id), () => this.fetchModels({ userPrompt: '', accountId: id })).catch(() => {});
  }
  /** Read the default account's models into the catalog without waiting, at daemon start and when accounts change. */
  warmModels() {
    if (!this.catalog) return;
    try {
      const id = this.store.view().routing.defaults[this.provider];
      if (!this.signingIn(id)) this.catalog.cache.warm(this.catalog.cache.key(this.provider, id), () => this.fetchModels({ userPrompt: '', accountId: id }));
    } catch { /* No usable default account yet. */ }
  }
  private guards(input: ExecutorRunInput, id: string) {
    const assertRoute = () => {
      input.assertRoute?.();
      this.store.selection(this.provider, this.store.repository(input.cwd), id);
      if (this.signingIn(id)) throw new AccountPolicyError('Finish this account’s sign-in before starting work.');
    };
    if (this.provider !== 'codex') return { assertRoute };
    const codexWorkspaceRequired = () => this.store.view().routing.rules.some(rule => rule.exclusive);
    return { assertRoute, codexWorkspaceRequired, assertCodexIdentity: (workspaceId: string | undefined) => {
      assertRoute();
      const store: ProviderAccountStore & {
        assertCodexIdentity?: (id: string, workspaceId: string | undefined) => void;
      } = this.store;
      try {
        if (store.assertCodexIdentity) store.assertCodexIdentity(id, workspaceId);
        else if (codexWorkspaceRequired())
          throw new AccountPolicyError('Cannot verify the exclusive Codex workspace.');
      } catch (error) {
        if (error instanceof AccountPolicyError) error.name = 'AccountPolicyError';
        throw error;
      }
    } };
  }
  private async acquire(input: ExecutorRunInput) {
    const { account, restricted } = this.store.selection(this.provider, this.store.repository(input.cwd), input.accountId ?? this.context.getStore());
    const id = account.id;
    if (this.signingIn(id)) throw new AccountPolicyError('Finish this account’s sign-in before starting work.');
    this.active.set(id, (this.active.get(id) ?? 0) + 1);
    const release = () => this.active.set(id, (this.active.get(id) ?? 1) - 1);
    try {
      const guards = this.guards(input, id);
      if (id !== 'current' || account.identity || restricted) await this.verify(id, this.provider === 'codex' ? input.signal : undefined);
      guards.assertRoute();
      return { bound: { ...input, accountId: id, ...guards }, entry: this.entry(id), release };
    } catch (error) { release(); throw error; }
  }
  async models(input: ExecutorRunInput = { userPrompt: '' }) {
    if (!this.catalog) return this.fetchModels(input);
    const accountId = this.bindInput(input).accountId;
    const models = await this.catalog.cache.get(this.catalog.cache.key(this.provider, accountId), () => this.fetchModels({ ...input, accountId }));
    return this.catalog.decorate?.(models) ?? models;
  }
  private async fetchModels(input: ExecutorRunInput) {
    const selected = await this.acquire(input);
    try { return await selected.entry.models(); } finally { selected.release(); }
  }
  async run(input: ExecutorRunInput) {
    const selected = await this.acquire(input);
    try { return await selected.entry.run(selected.bound); } finally { selected.release(); }
  }
  async *runStream(input: ExecutorRunInput) {
    const selected = await this.acquire(input);
    try { yield* selected.entry.runStream(selected.bound); } finally { selected.release(); }
  }
  async withOwnership<T>(input: ExecutorRunInput, action: () => Promise<T>) {
    const bound = this.bindInput(input);
    return this.context.run(bound.accountId, () => this.entry(bound.accountId).withOwnership(bound, () => {
      this.guards(input, bound.accountId).assertRoute();
      return action();
    }));
  }
  health() {
    const view = this.store.view();
    // Presence is provider-wide. A default profile failure cannot block a valid work profile.
    return { ...this.entry(view.routing.defaults[this.provider]).health(),
      accountScoped: view.accounts.filter(a => a.provider === this.provider).length > 1 || view.routing.rules.length > 0 };
  }
  subscribe(listener: () => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  async usage({ accountId: id, verifyCodex }: import('@lucidity/runtime').UsageOptions = {}) {
    if (id && this.provider === 'codex' && !verifyCodex) throw new AccountPolicyError('Cannot verify usage.');
    const { routing } = this.store.view();
    if (!id && routing.rules.some(rule => 'exclusive' in rule && rule.exclusive))
      throw new AccountPolicyError('Update Lucidity to check usage for this workspace.');
    return this.entry(id ?? routing.defaults[this.provider]).usage({ verifyCodex });
  }
  async commands(input?: Pick<ExecutorRunInput, 'cwd' | 'permissionMode' | 'mcp'>) {
    const selected = await this.acquire({ userPrompt: '', ...input });
    try { return await selected.entry.commands(input); } finally { selected.release(); }
  }
  async mcpStatus(input?: Pick<ExecutorRunInput, 'cwd' | 'permissionMode' | 'mcp'>) {
    const selected = await this.acquire({ userPrompt: '', ...input });
    try { return await selected.entry.mcpStatus(selected.bound); } finally { selected.release(); }
  }
  async inspect(ref: ProviderRunRef, options?: { cwd?: string; timeoutMs?: number }) {
    const selected = await this.acquire({ userPrompt: '', cwd: options?.cwd, accountId: ref.accountId ?? 'current' });
    try {
      const { assertRoute, assertCodexIdentity, codexWorkspaceRequired } = selected.bound;
      const result = await selected.entry.inspect(ref, { ...options, assertRoute, assertCodexIdentity, codexWorkspaceRequired });
      assertRoute();
      return result;
    } finally { selected.release(); }
  }
  private running(id: string) { return [...this.entries.values()].find(entry => ['active', 'starting'].includes(entry.steeringState(id))); }
  steeringState(id: string) { return this.running(id)?.steeringState(id) ?? 'not_running' as const; }
  steer(id: string, text: string, images?: ExecutorRunInput['images'], options?: SteeringOptions) {
    const entry = this.running(id);
    if (!entry) return Promise.reject(new Error('This turn is no longer running.'));
    return entry.steer(id, text, images, options);
  }
  async interrupt(id: string) { return await this.running(id)?.interrupt(id) ?? false; }
  async dispose() { this.unsubscribe(); await Promise.all([...this.entries.values()].map(entry => entry.dispose())); }
}
