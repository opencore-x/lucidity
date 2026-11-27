import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { ClaudeAgentExecutor, CodexRpc, initializeCodex, claudeLoginBinary, isolatedClaudeEnv } from '@lucidity/runtime';
import { ProviderAccountCommandSchema, type ProviderAccountCommand, type ProviderAccountsView, type ProviderAccount } from '@lucidity/shared';
import { ProviderAccountStore, AccountPolicyError } from './store.js';

type Provider = ProviderAccount['provider'];
type Login = ProviderAccountsView['logins'][number];
export interface AccountDriver {
  check(provider: Provider, directory: string, current: boolean): Promise<{ key: string; label: string }>;
  login(provider: Provider, directory: string, update: (patch: Partial<Login>) => void, signal: AbortSignal): Promise<void>;
}

/** Login challenges are transient and returned only through the authenticated computer room. */
export class ProviderAccountService {
  private logins = new Map<string, { view: Login; abort: AbortController }>();
  constructor(readonly store: ProviderAccountStore, private driver: AccountDriver,
    private reset: (provider: Provider, id: string) => Promise<void> = async () => {}) {}
  signingIn(provider: Provider, id: string) { return [...this.logins.values()].some(l => l.view.provider === provider && l.view.accountId === id && l.view.state === 'waiting'); }
  view(): ProviderAccountsView { return { ...this.store.view(), logins: [...this.logins.values()].map(l => ({ ...l.view })) }; }
  async verify(provider: Provider, id: string) {
    try {
      const identity = await this.driver.check(provider, this.store.directory(provider, id), id === 'current');
      this.store.verified(provider, id, identity.key, identity.label);
    } catch (error) {
      this.store.unavailable(provider, id);
      if (error instanceof AccountPolicyError) throw error;
      throw new AccountPolicyError('Could not verify this account. Check sign-in in AI providers before continuing.');
    }
  }
  async command(raw: ProviderAccountCommand): Promise<ProviderAccountsView> {
    const command = ProviderAccountCommandSchema.parse(raw);
    if (command.action === 'list') return this.view();
    if (command.action === 'route') this.store.route(command.revision, command.routing);
    else if (command.action === 'cancel') {
      const login = this.logins.get(command.loginId);
      if (login?.view.state === 'waiting') { login.view.state = 'cancelled'; login.view.message = 'Sign-in cancelled.'; login.abort.abort(); }
    } else if (command.action === 'add') this.store.add(command.provider, command.label, command.directory);
    else {
      const { provider, accountId } = command;
      this.store.get(provider, accountId);
      if (command.action === 'rename') this.store.rename(provider, accountId, command.label);
      else if (command.action === 'check') await this.verify(provider, accountId);
      else {
        if (this.signingIn(provider, accountId)) throw new Error('This account already has a sign-in in progress.');
        if (command.action === 'remove') { await this.reset(provider, accountId); this.store.remove(provider, accountId); }
        else await this.start(provider, accountId);
      }
    }
    return this.view();
  }
  private async start(provider: Provider, accountId: string) {
    // Native current profiles may be shared with terminal sessions we cannot observe.
    if (accountId === 'current') throw new Error('Use Add account for a separate sign-in. The current terminal account stays unchanged.');
    const id = randomUUID(), abort = new AbortController();
    const view: Login = { id, provider, accountId, state: 'waiting', message: 'Starting provider sign-in…', expiresAt: Date.now() + 600_000 };
    this.logins.set(id, { view, abort });
    try { await this.reset(provider, accountId); }
    catch (error) { this.logins.delete(id); throw error; }
    const timer = setTimeout(() => { view.state = 'expired'; view.message = 'Sign-in expired. Try again.'; abort.abort(); }, 600_000);
    timer.unref();
    void (async () => {
      try {
        await this.driver.login(provider, this.store.directory(provider, accountId), patch => { if (view.state === 'waiting') Object.assign(view, patch); }, abort.signal);
        if (abort.signal.aborted) return;
        await this.verify(provider, accountId);
        if (abort.signal.aborted) return;
        view.state = 'complete'; view.message = 'Account connected.';
      } catch {
        if (view.state === 'waiting') { view.state = 'failed'; view.message = 'Sign-in could not be completed. Check the provider on your computer, then try again.'; }
      } finally {
        clearTimeout(timer); delete view.url; delete view.code;
        const cleanup = setTimeout(() => this.logins.delete(id), 60_000); cleanup.unref();
      }
    })();
  }
  dispose() { for (const login of this.logins.values()) login.abort.abort(); }
}

export function nativeAccountDriver(oauthToken?: string): AccountDriver {
  return {
    async check(provider, directory, current) {
      if (provider === 'claude') {
        const adapter = new ClaudeAgentExecutor(current ? { oauthToken } : { configDirectory: directory });
        try {
          const account = await adapter.account();
          if (!account.email) throw new Error('Provider did not identify this account.');
          return { key: JSON.stringify([account.email.toLowerCase(), account.organization ?? '']), label: [account.email, account.organization].filter(Boolean).join(' · ') };
        } finally { await adapter.dispose(); }
      }
      const rpc = new CodexRpc(undefined, undefined, current ? undefined : { CODEX_HOME: directory });
      try {
        await initializeCodex(rpc);
        const result = await rpc.request<{ account: { type: string; email?: string; workspaceName?: string }; workspaceRouting?: { chatgptAccountId?: string } }>('account/read', { refreshToken: false });
        if (result.account?.type !== 'chatgpt' || !result.account.email) throw new Error('Provider did not identify this account.');
        return { key: JSON.stringify([result.account.email.toLowerCase(), result.workspaceRouting?.chatgptAccountId ?? result.account.workspaceName ?? '']), label: [result.account.email, result.account.workspaceName].filter(Boolean).join(' · ') };
      } finally { await rpc.close(); }
    },
    async login(provider, directory, update, signal) {
      if (provider === 'claude') {
        // Claude owns its browser callback and SSO. A phone never receives a localhost callback.
        update({ message: 'Finish Claude sign-in in the browser on your paired computer.' });
        await new Promise<void>((resolve, reject) => {
          const child = spawn(claudeLoginBinary(), ['auth', 'login', '--claudeai'], { env: isolatedClaudeEnv(directory), stdio: ['ignore', 'ignore', 'ignore'], signal, windowsHide: true });
          child.once('error', () => reject(new Error('Claude sign-in failed.')));
          child.once('close', code => code === 0 ? resolve() : reject(new Error('Claude sign-in failed.')));
        });
        return;
      }
      const rpc = new CodexRpc(undefined, undefined, { CODEX_HOME: directory });
      let loginId: string | undefined;
      const cancel = () => { void (async () => { try { if (loginId) await rpc.request('account/login/cancel', { loginId }); } finally { await rpc.close(); } })().catch(() => {}); };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        signal.throwIfAborted(); await initializeCodex(rpc, false);
        const result = await rpc.request<{ loginId: string; verificationUrl: string; userCode: string }>('account/login/start', { type: 'chatgptDeviceCode' });
        loginId = result.loginId;
        const url = new URL(result.verificationUrl);
        if (url.protocol !== 'https:' || url.hostname !== 'auth.openai.com') throw new Error('Invalid provider sign-in URL.');
        update({ url: url.href, code: result.userCode, message: 'Open OpenAI sign-in and enter this code. Select the account you want to connect.' });
        for await (const event of rpc.events) {
          signal.throwIfAborted();
          if (event.method === 'account/login/completed' && event.params?.loginId === loginId) {
            if (!event.params.success) throw new Error('Codex sign-in failed.');
            return;
          }
        }
        throw new Error('Codex sign-in disconnected.');
      } finally { signal.removeEventListener('abort', cancel); await rpc.close(); }
    },
  };
}
