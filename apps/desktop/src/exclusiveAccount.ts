import type { ProviderAccountRule, ProviderAccountsView } from '@lucidity/shared';

export interface ExclusiveAccount {
  state: 'ready' | 'signed-out' | 'unverified' | 'repository-unknown' | 'checking' | 'unavailable' | 'conflict';
  id?: string;
  label?: string;
}
export interface ExclusiveAccountDisplay {
  id?: string;
  label: string;
}

type Scope = { repoId: string; workerId?: string };
type Route = Scope & {
  revision?: string;
  state: 'ordinary' | 'exclusive' | 'conflict' | 'unknown';
  accountId?: string;
};
type View = Omit<ProviderAccountsView, 'workspaceRoutes'> & { exclusiveSupported?: true; workspaceRoutes?: Route[] };
type Rule = ProviderAccountRule & { exclusive?: true };
export type RouteTarget = Scope & { id: string; revision?: string; session?: string };
export type AccountRouteReadMode = 'reset' | 'reconnect' | 'poll' | 'changed' | 'retry';
type Reading = { target: RouteTarget; account?: ExclusiveAccount; stale?: boolean; wasOrdinary?: boolean };
type List = (command: { action: 'list'; workspaces?: Scope[] }) => Promise<View>;

function matches(a: RouteTarget, b: RouteTarget) {
  return a.revision === b.revision && a.session === b.session && a.repoId === b.repoId && a.workerId === b.workerId;
}

export function checkingAccountRoute(account?: ExclusiveAccount): boolean {
  return account?.state === 'checking' || account?.state === 'unavailable' || account?.state === 'repository-unknown';
}

function resolve(view: View, target: RouteTarget, rules: Rule[]): ExclusiveAccount | undefined {
  const routes = view.workspaceRoutes?.filter(r => r.repoId === target.repoId && r.workerId === target.workerId);
  const route = routes?.length === 1 ? routes[0] : undefined;
  const unknown = { state: 'repository-unknown' } as const;
  if (!route?.revision || route.revision !== (target.workerId ? '0' : target.revision)) return unknown;
  if (route.state === 'ordinary' && !route.accountId) return;
  if (route.state === 'conflict' && !route.accountId) return { state: 'conflict' };
  if (route.state !== 'exclusive' && route.state !== 'conflict') return unknown;
  if (!rules.some(rule => rule.accountId === route.accountId)) return unknown;
  const account = view.accounts.find(a => a.provider === 'codex' && a.id === route.accountId);
  if (!account) return { state: route.state === 'conflict' ? 'conflict' : 'unverified' };
  // Match AI accounts before sending labels to the renderer or offline snapshots.
  const label = account.source === 'current' && account.label === 'Current computer account' ? 'Personal'
    : account.label.replace(/[\p{L}\p{N}.!#$%&'*+/=?^_\x60{|}~+-]+@([\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*)/gu,
      (email, domain: string) => `${email[0]}•••@${domain}`);
  const pending = view.logins.some(l => l.provider === 'codex' && l.accountId === account.id && l.state === 'waiting');
  return { id: account.id, label, state: route.state === 'conflict' ? 'conflict' : pending ? 'unverified'
    : account.status === 'signed-in' ? 'ready' : account.status === 'sign-in-needed' ? 'signed-out' : 'unverified' };
}

/** Keep only the result for each conversation. Never send its session ID to the list endpoint. */
export class AccountRoutes {
  private revision = -1;
  private generation = 0;
  private routes?: Map<string, Reading>;
  private paused?: 'checking' | 'reconnecting' | 'unavailable' | 'retrying';

  get(target: RouteTarget): ExclusiveAccount | undefined {
    if (this.paused) return { state: this.needsRetry ? 'unavailable' : 'checking' };
    if (!this.routes) return;
    const reading = this.routes.get(target.id);
    return reading && !reading.stale && matches(reading.target, target) ? reading.account : { state: 'checking' };
  }

  get needsRetry() { return this.paused === 'retrying' || this.paused === 'unavailable'; }

  isVerifiedOrdinary(target: RouteTarget) {
    return this.revision >= 0 && !this.get(target);
  }

  displayWhileChecking(target: RouteTarget, ready: boolean): ExclusiveAccountDisplay | undefined {
    const previous = this.routes?.get(target.id);
    const account = previous?.account;
    if (!previous || !account || !matches(previous.target, target) ||
        (ready && !this.paused && !previous.stale)) return;
    if (account.state === 'conflict') return account.label
      ? { id: account.id, label: `${account.label} (account conflict)` } : { label: 'Account conflict' };
    if (account.state === 'unverified') return account.label
      ? { id: account.id, label: `${account.label} (unverified)` } : { label: 'Account verification required' };
    if (!account.id || !account.label) return;
    if (account.state === 'signed-out') return { id: account.id, label: `${account.label} (sign-in required)` };
    if (account.state !== 'ready') return;
    const status = !ready ? 'last verified' : this.needsRetry ? 'unverified' : 'checking';
    return { id: account.id, label: `${account.label} (${status})` };
  }

  // Previously ordinary conversations may still save locally. Dispatch always
  // uses get(), including when a rule or the repository changed while away.
  canSaveOrdinary(target: RouteTarget) {
    if (this.paused === 'checking' || this.paused === 'unavailable') return false;
    if (!this.routes) return this.revision >= 0;
    const reading = this.routes.get(target.id);
    return !!reading && (!reading.account || reading.wasOrdinary === true) && matches(reading.target, target);
  }

  disconnect(unsupported = false) {
    this.generation++;
    if (unsupported && (this.routes || this.paused)) this.paused = 'unavailable';
  }

  get accountRevision() { return this.revision; }
  get locked() { return !!this.routes && !this.paused; }

  invalidate(id: string) {
    const reading = this.routes?.get(id);
    if (this.locked && reading) {
      reading.stale = true;
      this.generation++;
    }
  }

  async refresh(targets: RouteTarget[], list: List, mode: AccountRouteReadMode) {
    const previous = this.routes;
    let partial = (mode === 'changed' || mode === 'retry') && !!previous && !this.paused;
    const pendingState = mode === 'retry' ? 'repository-unknown' : 'checking';
    let todo = partial ? targets.filter(target => this.get(target)?.state === pendingState) : targets;
    const keepOrdinary = mode !== 'reset' && this.paused !== 'checking' && this.paused !== 'unavailable';
    if (partial && !todo.length) return;
    const generation = ++this.generation;
    if (mode === 'reset') this.paused = 'checking';
    if (mode === 'reconnect' && !this.paused) this.paused = 'reconnecting';
    try {
      const next = new Map<string, Reading>();
      let revision: number | undefined;
      // Most computers have no locks. Their first reply covers all repositories.
      do {
        const batch = todo.slice(0, 32);
        const view = await list({ action: 'list', ...(batch.length ? {
          workspaces: batch.map(({ repoId, workerId }) => workerId ? { repoId, workerId } : { repoId }),
        } : {}) });
        if (generation !== this.generation) return;
        if (view.revision < this.revision || (revision !== undefined && revision !== view.revision))
          throw Error('Account rules changed during verification.');
        revision = view.revision;
        const rules = (view.routing.rules as Rule[]).filter(rule => rule.exclusive);
        if (!rules.length) {
          this.revision = revision;
          this.routes = undefined;
          this.paused = undefined;
          return;
        }
        if (!view.exclusiveSupported || rules.some(r => r.provider !== 'codex' || r.scope !== 'organization'))
          throw Error('Unsupported exclusive assignment.');
        if (revision !== this.revision) this.paused = 'checking';
        if (partial && revision !== this.revision) {
          // A changed rule can affect even untouched conversations.
          partial = false;
          todo = targets;
          continue;
        }
        for (const target of batch) {
          const account = resolve(view, target, rules);
          const cached = previous?.get(target.id);
          const wasOrdinary = account?.state === 'repository-unknown' && keepOrdinary && revision === this.revision &&
            !!cached && (!cached.account || cached.wasOrdinary) && matches(cached.target, target);
          next.set(target.id, { target, account, wasOrdinary });
        }
        todo = todo.slice(batch.length);
      } while (todo.length);
      if (partial) for (const target of targets) {
        const cached = previous?.get(target.id);
        if (!next.has(target.id) && cached && matches(cached.target, target)) next.set(target.id, cached);
      }
      this.revision = revision;
      this.routes = next;
      this.paused = undefined;
    } catch {
      if (generation === this.generation) {
        // Never carry ordinary outbox privileges across account changes or an initial read.
        this.paused = this.paused === 'checking' || this.paused === 'unavailable' || this.revision < 0
          ? 'unavailable' : 'retrying';
      }
    }
  }
}
