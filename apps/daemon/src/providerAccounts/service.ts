import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { ClaudeAgentExecutor, CodexRpc, initializeCodex, claudeLoginBinary, isolatedClaudeEnv, bundledCodexEntrypoint, codexSubscriptionEnv,
  CodexAccountLookupError, CodexRpcError, readCodexAccount, codexWorkspaceId } from '@lucidity/runtime';
import { ProviderAccountCommandSchema, TOKEN_IDENTITY_LABEL, providerAccountTarget,
  type AccountWorkspace, type AccountWorkspaceRoute, type ProviderAccountCommand, type ProviderAccountsView, type ProviderAccount } from '@lucidity/shared';
import { ProviderAccountStore, AccountPolicyError, CodexWorkspaceUnverified, matchesIdentity, type VerifiedIdentity as AccountIdentity } from './store.js';
import { spawnLoginPty, signInUrl, tail, stripTerminalCodes, type LoginSpawn } from './loginPty.js';
import { findToken, redactTokens, isPastedToken } from './claudeToken.js';
import { discoverProfiles } from './discover.js';

type Provider = ProviderAccount['provider'];
type Login = ProviderAccountsView['logins'][number];
type LoginMethod = NonNullable<Login['method']>;
type VerificationPurpose = 'ordinary' | 'login' | 'recovery';
// Confirmed sign-out can still use fallback when the account route allows it.
class AccountSignInRequired extends AccountPolicyError {
  override name = 'AccountSignInRequired';
}
/** Lets a driver receive keystrokes for an interactive sign-in, such as a pasted browser code. */
export interface LoginIO {
  onInput(write: (data: string) => void): void;
  /** `token` runs `claude setup-token` and hands the result to `saveToken` instead of signing the terminal in. */
  mode?: LoginMethod;
  saveToken?(token: string): Promise<void>;
}
/** Where the long-lived token lives. The service never sees it outside the sign-in that produced it. */
export interface TokenVault {
  save(id: string, token: string, pasted?: boolean, createdAt?: number): Promise<void>; clear(id: string): Promise<void>;
  readonly storage?: 'keychain' | 'file';
  info(id: string): { savedAt: number; expiresAt?: number } | undefined; get(id: string): string | undefined;
}
export interface AccountDriver {
  codexCliLogin?: true;
  check(provider: Provider, directory: string, current: boolean, token?: string, signal?: AbortSignal, retryRead?: boolean): Promise<AccountIdentity | null>;
  login(provider: Provider, directory: string, update: (patch: Partial<Login>) => void, signal: AbortSignal, current: boolean, io?: LoginIO): Promise<void>;
}

/** Login challenges are transient and returned only through the authenticated computer room. */
export class ProviderAccountService {
  private logins = new Map<string, { view: Login; abort: AbortController; write?: (data: string) => void }>();
  private inspected = new Map<Provider, AccountIdentity | null | undefined>();
  private inspecting = new Map<Provider, Promise<void>>();
  private codexCliActive = false;
  constructor(readonly store: ProviderAccountStore, private driver: AccountDriver,
    private reset: (provider: Provider, id: string) => Promise<void> = async () => {}, private tokens?: TokenVault) {}
  signingIn(provider: Provider, id: string) { return [...this.logins.values()].some(l => l.view.provider === provider && l.view.accountId === id && l.view.state === 'waiting'); }
  view(): ProviderAccountsView {
    const view = this.store.view();
    const accounts = view.accounts.map((account): ProviderAccount => {
      const { provider, id } = account;
      const held = provider === 'claude' ? this.tokens?.info(id) : undefined;
      if (held) account = { ...account, ...(held.expiresAt !== undefined ? { tokenExpiresAt: held.expiresAt } : {}), ...(held.savedAt ? { tokenSavedAt: held.savedAt } : {}), tokenStorage: this.tokens?.storage ?? 'file' };
      if (id !== 'current' || !this.inspected.has(provider) || this.signingIn(provider, id)) return account;
      const identity = this.inspected.get(provider);
      const bound = this.store.get(provider, id);
      if (identity === undefined) return { ...account, status: 'unknown' as const };
      if (!identity) return { ...account, status: 'sign-in-needed' as const };
      const byToken = isTokenIdentity(identity);
      // A token cannot say whose it is, so it is not held to the account the computer was first signed in to.
      const matches = byToken || matchesIdentity(bound, identity);
      if (provider === 'codex') {
        try { this.store.assertCodexIdentity(id, identity.workspaceId, !!bound.workspaceId); }
        catch (error) {
          return { ...account, status: error instanceof CodexWorkspaceUnverified || matches ? 'unknown' as const : 'sign-in-needed' as const };
        }
      }
      if (!matches) return { ...account, status: 'sign-in-needed' as const };
      // A token the computer is using but never stored lives in its config file.
      return { ...account, ...(byToken && !held ? { tokenStorage: 'config' as const } : {}), status: 'signed-in' as const, identity: identity.label, plan: identity.plan };
    });
    const profiles = (['claude', 'codex'] as const).flatMap(provider => discoverProfiles(provider,
      view.accounts.filter(a => a.provider === provider).map(a => this.store.directory(provider, a.id))).map(profile => ({ provider, ...profile })));
    return { ...view, accounts, profiles, exclusiveSupported: true, ...(this.tokens ? { tokenSupported: true } : {}),
      codexCliLogin: this.driver.codexCliLogin, logins: [...this.logins.values()].map(l => ({ ...l.view })) };
  }
  private inspectCurrent(provider: Provider): Promise<void> {
    if (this.signingIn(provider, 'current')) return Promise.resolve();
    const existing = this.inspecting.get(provider);
    if (existing) return existing;
    const inspection = this.driver.check(provider, this.store.directory(provider, 'current'), true).catch(() => undefined).then(identity => {
      if (this.inspecting.get(provider) !== inspection) return;
      this.inspecting.delete(provider);
      this.inspected.set(provider, identity);
    });
    this.inspecting.set(provider, inspection);
    return inspection;
  }
  private readonly recovery = new Set<string>();
  private readonly lifetime = new AbortController();
  private readonly codexChecks = new Map<string, Promise<void>>();

  verify(provider: Provider, id: string, signal?: AbortSignal): Promise<void> {
    // Callers with independent cancellation cannot share an in-flight request.
    if (provider !== 'codex' || signal) return this.verifyIdentity(provider, id, 'ordinary', signal);
    const pending = this.codexChecks.get(id);
    if (pending) return pending;
    const check = this.verifyIdentity(provider, id, 'ordinary').finally(() => this.codexChecks.delete(id));
    this.codexChecks.set(id, check);
    return check;
  }

  private async verifyIdentity(provider: Provider, id: string, purpose: VerificationPurpose, caller?: AbortSignal) {
    const signal = caller ? AbortSignal.any([this.lifetime.signal, caller]) : this.lifetime.signal;
    try {
      signal.throwIfAborted();
      const directory = this.store.directory(provider, id);
      const identity = await this.driver.check(provider, directory, id === 'current',
        provider === 'claude' ? this.tokens?.get(id) : undefined, signal, purpose === 'ordinary');
      signal.throwIfAborted();
      if (purpose === 'recovery' && !this.canRecover(id)) return;
      if (!identity) throw new AccountSignInRequired('Sign in to this account in AI providers before continuing.');
      this.store.verified(provider, id, identity.key, identity.label, identity.plan, identity.workspaceId, identity.displayKey);
    } catch (error) {
      signal.throwIfAborted();
      if (purpose === 'recovery' && !this.canRecover(id)) return;
      const needsSignIn = error instanceof AccountPolicyError && !(error instanceof CodexWorkspaceUnverified);
      this.store.unavailable(provider, id, needsSignIn ? 'sign-in-needed' : 'unknown');
      if (error instanceof AccountPolicyError) throw error;
      if (error instanceof CodexAccountLookupError) {
        if (provider === 'codex' && error.transient && purpose === 'ordinary') this.scheduleRecovery(id, signal);
        throw new AccountPolicyError(error.message);
      }
      throw new AccountPolicyError('Could not verify this account. Retry verification in AI providers.');
    } finally {
      if (id === 'current') {
        this.inspected.delete(provider);
        this.inspecting.delete(provider);
      }
    }
  }
  private async routeExclusive({ revision, routing }: Extract<ProviderAccountCommand, { action: 'routeExclusive' }>) {
    const current = this.store.view();
    if (revision !== current.revision) throw new AccountPolicyError('Accounts changed on another device. Reload before saving.');
    const verified = new Map<string, AccountIdentity>();
    for (const rule of routing.rules) {
      if (!rule.exclusive) continue;
      const id = rule.accountId;
      const target = providerAccountTarget(rule.target, 'organization');
      if (current.routing.rules.some(old => old.exclusive && old.target === target && old.accountId === id)) continue;
      if (this.signingIn('codex', id)) throw new AccountPolicyError('Finish signing in before making this assignment exclusive.');
      const directory = this.store.directory('codex', id);
      const identity = await this.driver.check('codex', directory, id === 'current').catch(() => undefined);
      if (!identity?.workspaceId) throw new AccountPolicyError('Cannot verify the Codex workspace. Check sign-in and try again.');
      verified.set(id, identity);
    }
    for (const id of verified.keys()) {
      if (this.signingIn('codex', id)) throw new AccountPolicyError('Sign-in changed during verification. Try again.');
    }
    // The store checks the revision again after every asynchronous check has finished.
    this.store.route(revision, routing, verified);
    if (verified.has('current')) {
      this.inspecting.delete('codex');
      this.inspected.delete('codex');
    }
  }
  // A failed auxiliary read can leave a locked account unknown even when no turn is
  // running. Recover once after the outage without resubmitting any user input.
  private canRecover(id: string) {
    return !this.lifetime.signal.aborted && !this.signingIn('codex', id) &&
      this.store.view().routing.rules.some(rule => rule.exclusive && rule.accountId === id) &&
      this.store.get('codex', id).status === 'unknown';
  }
  private scheduleRecovery(id: string, signal: AbortSignal) {
    if (signal.aborted || this.recovery.has(id) || !this.canRecover(id)) return;
    const cancel = () => {
      clearTimeout(timer);
      this.recovery.delete(id);
    };
    const timer = setTimeout(async () => {
      signal.removeEventListener('abort', cancel);
      try {
        if (!signal.aborted && this.canRecover(id)) await this.verifyIdentity('codex', id, 'recovery', signal);
      } catch { /* The account stays blocked until a successful check. */ }
      finally { this.recovery.delete(id); }
    }, 10_000);
    timer.unref();
    this.recovery.add(id);
    signal.addEventListener('abort', cancel, { once: true });
  }

  async command(raw: ProviderAccountCommand,
    routes?: (scopes: AccountWorkspace[]) => Promise<AccountWorkspaceRoute[]>): Promise<ProviderAccountsView> {
    const command = ProviderAccountCommandSchema.parse(raw);
    if (command.action === 'list') {
      if (command.inspectCurrent) await Promise.all([this.inspectCurrent('claude'), this.inspectCurrent('codex')]);
      if (!routes || !command.workspaces?.length) return this.view();
      const before = this.store.view();
      if (!before.routing.rules.some(rule => rule.exclusive)) return this.view();
      const workspaceRoutes = await routes(command.workspaces);
      const view = this.view();
      if (view.revision !== before.revision) throw new AccountPolicyError('Accounts changed. Check the repository again.');
      return { ...view, workspaceRoutes };
    }
    if (command.action === 'route') this.store.route(command.revision, command.routing);
    else if (command.action === 'routeExclusive') await this.routeExclusive(command);
    else if (command.action === 'cancel') {
      const login = this.logins.get(command.loginId);
      if (login?.view.state === 'waiting') { login.view.state = 'cancelled'; login.view.message = 'Sign-in cancelled.'; login.abort.abort(); }
    } else if (command.action === 'clearToken' || command.action === 'saveToken') {
      if (!this.tokens) throw new Error('Update Lucidity on your computer to manage sign-in tokens.');
      const id = command.accountId ?? 'current';
      this.store.get('claude', id);
      if (this.signingIn('claude', id)) throw new Error('This account already has a sign-in in progress.');
      if (command.action === 'saveToken') {
        if (!isPastedToken(command.token)) throw new Error('That does not look like a Claude token. It starts with sk-ant-.');
        // Check it before keeping it, so a wrong paste never replaces a working sign-in.
        const identity = await this.driver.check('claude', this.store.directory('claude', id), id === 'current', command.token).catch(error => {
          console.error('[provider-accounts] token check failed:', error instanceof Error ? redactTokens(error.message) : 'unknown');
          throw new Error('Could not reach Claude to check that token. Try again in a moment.');
        });
        if (!identity) throw new Error('Claude rejected that token. Check that you copied all of it, or create a new one.');
        await this.tokens.save(id, command.token, true, command.createdAt);
      } else await this.tokens.clear(id);
      await this.reset('claude', id).catch(() => {});
      if (id === 'current') { this.inspected.delete('claude'); this.inspecting.delete('claude'); await this.inspectCurrent('claude'); }
      else await this.verify('claude', id).catch(() => {});
    } else if (command.action === 'input') {
      const login = this.logins.get(command.loginId);
      if (login?.view.state !== 'waiting' || !login.write) throw new Error('No sign-in is waiting for input.');
      login.write(command.data);
    } else if (command.action === 'add') this.store.add(command.provider, command.label, command.directory);
    else {
      const { provider, accountId } = command;
      this.store.get(provider, accountId);
      if (command.action === 'rename') this.store.rename(provider, accountId, command.label);
      else if (command.action === 'check') {
        try { await this.verify(provider, accountId); }
        catch (error) { if (!(error instanceof AccountSignInRequired)) throw error; }
      }
      else {
        if (this.signingIn(provider, accountId)) throw new Error('This account already has a sign-in in progress.');
        if (command.action === 'remove') { await this.reset(provider, accountId); this.store.remove(provider, accountId); if (provider === 'claude') await this.tokens?.clear(accountId).catch(() => {}); }
        else await this.start(provider, accountId, command.action === 'loginCli' ? 'cli' : command.method ?? 'signin');
      }
    }
    return this.view();
  }
  private async start(provider: Provider, accountId: string, method: LoginMethod) {
    const current = accountId === 'current';
    const token = method === 'token', cli = method === 'cli';
    if (token && (provider !== 'claude' || !this.tokens)) throw new Error('A one-year sign-in is only available for Claude accounts.');
    if (cli && !this.driver.codexCliLogin) throw new Error('Update Lucidity on your computer to run Codex CLI sign-in.');
    if (cli && this.codexCliActive) throw new Error('Finish or cancel the other Codex CLI sign-in first.');
    if (!cli && current && provider === 'codex') throw new Error('Choose a separate profile for ChatGPT device sign-in.');
    const id = randomUUID(), abort = new AbortController();
    if (cli) this.codexCliActive = true;
    const view: Login = { id, provider, accountId, method, state: 'waiting', message: 'Starting provider sign-in…', expiresAt: Date.now() + 600_000 };
    const entry: { view: Login; abort: AbortController; write?: (data: string) => void } = { view, abort };
    this.logins.set(id, entry);
    try { await this.reset(provider, accountId); }
    catch (error) { this.logins.delete(id); if (cli) this.codexCliActive = false; throw error; }
    const timer = setTimeout(() => { view.state = 'expired'; view.message = 'Sign-in expired. Try again.'; abort.abort(); }, 600_000);
    timer.unref();
    void (async () => {
      try {
        const directory = this.store.directory(provider, accountId);
        const existing = cli ? await this.driver.check(provider, directory, current, undefined, abort.signal) : null;
        abort.signal.throwIfAborted();
        if (!existing) await this.driver.login(provider, directory, patch => { if (view.state === 'waiting') Object.assign(view, patch); }, abort.signal, current,
          { onInput: write => { entry.write = write; }, mode: method, saveToken: token ? value => this.tokens!.save(accountId, value) : undefined });
        if (abort.signal.aborted) return;
        if (token) await this.reset(provider, accountId).catch(() => {});
        await this.verifyIdentity(provider, accountId, 'login', abort.signal);
        if (abort.signal.aborted) return;
        view.state = 'complete'; view.message = 'Account connected.';
      } catch {
        if (view.state === 'waiting') { view.state = 'failed'; view.message = 'Sign-in could not be completed. Check the provider on your computer, then try again.'; }
      } finally {
        if (cli) this.codexCliActive = false;
        clearTimeout(timer); delete view.url; delete view.code; delete view.output; delete entry.write;
        const cleanup = setTimeout(() => this.logins.delete(id), 60_000); cleanup.unref();
      }
    })();
  }
  dispose() {
    this.lifetime.abort();
    for (const login of this.logins.values()) login.abort.abort();
  }
}

/** `claude auth status --json`: true when signed in, false when Claude says it is signed out, and a rejection when we cannot tell. */
export function claudeCliSignedIn(binary: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve, reject) => {
    execFile(binary, ['auth', 'status', '--json'], { env, cwd: homedir(), signal, timeout: 10_000, maxBuffer: 64 * 1024, windowsHide: true }, (error, stdout) => {
      try {
        const { loggedIn } = JSON.parse(stdout);
        if (!error && loggedIn === true) { resolve(true); return; }
        if (error?.code === 1 && loggedIn === false) { resolve(false); return; }
      } catch {}
      reject(new Error('Could not check the existing Claude Code sign-in.'));
    });
  });
}

const acceptedTokens = new Map<string, number>();
/** Makes one tiny request with the token. True when Claude takes it, false on a 401, and throws when we cannot tell. */
export async function claudeTokenAccepted(binary: string, token: string, signal?: AbortSignal): Promise<boolean> {
  const id = createHash('sha256').update(token).digest('hex');
  if ((acceptedTokens.get(id) ?? 0) > Date.now()) return true;
  const stdout = await new Promise<string>((resolve, reject) => {
    execFile(binary, ['-p', 'Reply with the single word ok', '--model', 'haiku', '--output-format', 'json', '--max-turns', '1'],
      { env: { ...isolatedClaudeEnv(), CLAUDE_CODE_OAUTH_TOKEN: token }, cwd: homedir(), signal, timeout: 60_000, maxBuffer: 1024 * 1024, windowsHide: true },
      (error, out) => { if (out) resolve(out); else reject(error ?? new Error('Claude returned nothing.')); });
  });
  let result: { is_error?: boolean; api_error_status?: number };
  try { result = JSON.parse(stdout); } catch { throw new Error('Could not read Claude’s answer.'); }
  if (result.is_error !== true) { acceptedTokens.set(id, Date.now() + 10 * 60_000); return true; }
  if (result.api_error_status === 401 || result.api_error_status === 403) return false;
  throw new Error('Claude could not be reached to check the token.');
}

function isTokenIdentity(identity: AccountIdentity | null | undefined) { return !!identity && identity.key.startsWith('["token"'); }

function providerPlan(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const plan = value.trim();
  return plan && plan.length <= 80 && plan.toLowerCase() !== 'unknown' ? plan : undefined;
}

/** Replaceable for tests: the Claude binary the checks run, and the executor that reads the account. */
export interface DriverSeams {
  binary?: () => string;
  codexEntrypoint?: () => string;
  executor?: (options: ConstructorParameters<typeof ClaudeAgentExecutor>[0]) => ClaudeAgentExecutor;
}

export function nativeAccountDriver(oauthToken?: string | (() => string | undefined), spawnPty?: LoginSpawn, seams: DriverSeams = {}): AccountDriver {
  const currentToken = () => typeof oauthToken === 'function' ? oauthToken() : oauthToken;
  const binaryPath = seams.binary ?? claudeLoginBinary;
  return {
    codexCliLogin: true,
    async check(provider, directory, current, token, signal, retryRead = false) {
      if (provider === 'claude') {
        const options = current ? { oauthToken: token ?? currentToken() } : { configDirectory: directory, ...(token ? { oauthToken: token } : {}) };
        const adapter = seams.executor?.(options) ?? new ClaudeAgentExecutor(options);
        try {
          const account = await adapter.account();
          const effective = token ?? (current ? currentToken() : undefined);
          if (!account.email && effective) {
            // A long-lived token can run Claude without being allowed to read the profile, and Claude reports a made-up token the same way.
            // One small request is the only thing that tells them apart.
            if (!(await claudeTokenAccepted(binaryPath(), effective))) return null;
            return { key: JSON.stringify(['token', createHash('sha256').update(effective).digest('hex').slice(0, 16)]), label: TOKEN_IDENTITY_LABEL, plan: providerPlan(account.subscriptionType) };
          }
          if (!account.email) throw new Error('Provider did not identify this account.');
          return { key: JSON.stringify([account.email.toLowerCase(), account.organization ?? '']), label: [account.email, account.organization].filter(Boolean).join(' · '), plan: providerPlan(account.subscriptionType) };
        } catch (error) {
          const signedIn = await claudeCliSignedIn(binaryPath(), isolatedClaudeEnv(current ? undefined : directory)).catch(() => undefined);
          if (signedIn === false) return null;
          throw error;
        } finally { await adapter.dispose(); }
      }
      const rpc = new CodexRpc(undefined, undefined, current ? undefined : { CODEX_HOME: directory });
      try {
        // workspaceRouting is only returned to connections opting into the experimental protocol.
        await initializeCodex(rpc, false, true, signal);
        const result = await readCodexAccount(rpc, { signal, retry: retryRead ? () => true : undefined });
        if (result.account === null || result.account.type === 'apiKey') return null;
        if (result.account.type !== 'chatgpt' || typeof result.account.email !== 'string' || !result.account.email.trim())
          throw new CodexAccountLookupError();
        const workspaceId = codexWorkspaceId(result);
        const email = result.account.email.toLowerCase();
        return { key: JSON.stringify([email, workspaceId ?? result.account.workspaceName ?? '']),
          displayKey: JSON.stringify([email, result.account.workspaceName ?? '']), workspaceId,
          label: [result.account.email, result.account.workspaceName].filter(Boolean).join(' · '), plan: providerPlan(result.account.planType) };
      } catch (error) {
        if (error instanceof CodexRpcError && error.method === 'initialize' &&
            (error.failure === 'disconnected' || error.failure === 'timeout')) throw new CodexAccountLookupError(true);
        throw error;
      } finally { await rpc.close(); }
    },
    async login(provider, directory, update, signal, current, io) {
      if (provider === 'claude') {
        signal.throwIfAborted();
        const binary = binaryPath();
        // An explicit config directory changes the native credential store on some platforms.
        const env = isolatedClaudeEnv(current ? undefined : directory);
        if (io?.mode !== 'token' && current && await claudeCliSignedIn(binary, env, signal)) return;
        signal.throwIfAborted();
        if (io?.mode === 'token') {
          update({ message: 'Finish Claude sign-in in the browser. The token is saved on your computer and never shown here.' });
          let output = '', idle: ReturnType<typeof setTimeout> | undefined;
          const pty = await spawnLoginPty(binary, ['setup-token'], { env, cwd: homedir(), spawn: spawnPty }, chunk => {
            output = tail(output + chunk);
            update(claudeLoginProgress(output));
            // The screen can stay open after printing the token. Once it has been still for a moment, we have it all.
            clearTimeout(idle);
            if (findToken(stripTerminalCodes(output))) idle = setTimeout(() => pty.kill(), 2000);
          });
          io.onInput(data => writeClaudeCode(pty.write, output, data));
          const stop = () => pty.kill();
          signal.addEventListener('abort', stop, { once: true });
          if (signal.aborted) stop();
          try { await pty.exited; } finally { clearTimeout(idle); signal.removeEventListener('abort', stop); pty.kill(); }
          signal.throwIfAborted();
          const token = findToken(stripTerminalCodes(output));
          if (!token || !io.saveToken) throw new Error('Claude did not return a token.');
          await io.saveToken(token);
          return;
        }
        // Claude owns its browser callback and SSO. A phone never receives a localhost callback.
        update({ message: 'Finish Claude sign-in in the browser on your paired computer.' });
        let output = '';
        const pty = await spawnLoginPty(binary, ['auth', 'login', '--claudeai'], { env, cwd: homedir(), spawn: spawnPty }, chunk => {
          output = tail(output + chunk);
          update(claudeLoginProgress(output));
        });
        io?.onInput(data => writeClaudeCode(pty.write, output, data));
        const stop = () => pty.kill();
        signal.addEventListener('abort', stop, { once: true });
        if (signal.aborted) stop();
        try {
          if (await pty.exited !== 0) throw new Error('Claude sign-in failed.');
        } finally { signal.removeEventListener('abort', stop); pty.kill(); }
        return;
      }
      if (io?.mode === 'cli') {
        signal.throwIfAborted();
        const env = codexSubscriptionEnv();
        for (const key of ['CODEX_ACCESS_TOKEN', 'OPENAI_ACCESS_TOKEN', 'CODEX_AUTH_JSON']) delete env[key];
        if (!current) { env.CODEX_HOME = directory; delete env.CODEX_SQLITE_HOME; }
        update({ message: 'Finish the Codex CLI sign-in in the browser on your paired computer.' });
        let output = '';
        const pty = await spawnLoginPty(process.execPath, [(seams.codexEntrypoint ?? bundledCodexEntrypoint)(), 'login'],
          { env, cwd: homedir(), spawn: spawnPty }, chunk => {
            output = tail(output + chunk);
            const url = signInUrl(output, 'codex');
            if (url) update({ url });
          });
        const stop = () => pty.kill();
        signal.addEventListener('abort', stop, { once: true });
        if (signal.aborted) stop();
        try {
          if (await pty.exited !== 0) throw new Error('Codex CLI sign-in failed.');
        } finally { signal.removeEventListener('abort', stop); pty.kill(); }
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

function claudeLoginProgress(output: string): Partial<Login> {
  const url = signInUrl(output, 'claude');
  return { ...(url ? { url } : {}), ...(waitingForClaudeCode(output) ? { output: 'Paste the authorization code.' } : {}) };
}

function waitingForClaudeCode(output: string): boolean {
  return /\b(?:paste|enter)\b[^\n]{0,65}\bcode\b/i.test(stripTerminalCodes(output));
}

function writeClaudeCode(write: (value: string) => void, output: string, data: string): void {
  if (!waitingForClaudeCode(output) || !/^[\x21-\x7e]{1,3999}\r$/.test(data))
    throw new Error('Enter the authorization code shown by Claude.');
  write(data);
}
