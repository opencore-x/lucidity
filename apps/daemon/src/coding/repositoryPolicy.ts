import { decodeSession, type AgentProvider } from '@lucidity/runtime';
import { AccountPolicyError, type ProviderAccountStore } from '../providerAccounts/store.js';

type Accounts = Pick<ProviderAccountStore, 'view' | 'repository' | 'selection'>;
type Route = { provider?: AgentProvider; resume?: string; handoff?: { from: AgentProvider } };

/** Repository IDs are local labels. Only the live Git origin can identify a protected workspace. */
export class RepositoryPolicy {
  constructor(private accounts: Accounts) {}

  private locks() {
    return this.accounts.view().routing.rules.filter(rule => 'exclusive' in rule && rule.exclusive === true);
  }

  active() { return this.locks().length > 0; }

  origin(path: string | undefined, route: Route = {}) {
    if (!this.active()) return undefined;
    const origin = path && this.accounts.repository(path);
    if (!origin) throw new AccountPolicyError('Cannot verify the repository for exclusive AI account routing. Check its Git origin.');
    const session = route.resume ? decodeSession(route.resume) : undefined;
    if (session) this.accounts.selection(session.provider, origin, session.accountId ?? 'current');
    if (route.provider) this.accounts.selection(route.provider, origin);
    if (route.handoff) this.accounts.selection(route.handoff.from, origin);
    return origin;
  }

  scratch(path: string) {
    if (this.active() && this.accounts.repository(path))
      throw new AccountPolicyError('This automation needs a scratch directory outside a Git repository.');
    return undefined;
  }

  transfer(source: Route & { path: string }, target: Route & { path: string }) {
    const from = this.origin(source.path, source);
    const to = this.origin(target.path, target);
    if (!from || !to) return undefined;
    const locks = this.locks();
    const account = (origin: string) => locks.find(rule => origin.startsWith(rule.target + '/'))?.accountId;
    if (account(from) !== account(to))
      throw new AccountPolicyError('Agent messages cannot cross an exclusive AI account assignment.');
    return { from, to };
  }

  guard(root: string, route: Route = {}) {
    const expected = this.origin(root);
    return (path: string) => this.check(path, expected, route);
  }

  check(path: string | undefined, expected: string | undefined, route: Route = {}) {
    const origin = this.origin(path, route);
    if (!origin) return;
    if (origin !== expected)
      throw new AccountPolicyError('The repository changed or could not be verified. Review the Git origin before resending.');
    return origin;
  }
}
