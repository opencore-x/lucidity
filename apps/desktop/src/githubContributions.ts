import {
  GITHUB_CONNECT_REDIRECT, GitHubConnectCompleteSchema, GitHubConnectionSchema, GitHubConnectionStatusSchema,
  GitHubConnectStartSchema, GitHubContributionsResponseSchema,
} from '@lucidity/shared';
import type { z } from 'zod';

export const GITHUB_CALLBACK_SCHEME = new URL(GITHUB_CONNECT_REDIRECT).protocol.slice(0, -1);

type Session = { accountId: string; credential: string };
type Attempt = { session: Session; state: string; expiresAt: number };

export class GitHubContributionsService {
  private attempt?: Attempt;
  private starting = false;

  constructor(private readonly options: {
    apiUrl: string;
    session: () => Session | undefined;
    openBrowser: (url: string) => Promise<void>;
    changed: (accountId: string, error?: string) => void;
    fetch?: typeof fetch;
  }) {}

  private session(accountId: string): Session {
    const session = this.options.session();
    if (!session || session.accountId !== accountId) throw Error('Your Lucidity account changed. Reopen Contributions.');
    return session;
  }

  private isCurrent(session: Session) {
    const current = this.options.session();
    return current?.accountId === session.accountId && current.credential === session.credential;
  }

  private async request<T>(session: Session, path: string, schema: z.ZodType<T>, post?: { code?: string; state?: string }): Promise<T> {
    const response = await (this.options.fetch ?? fetch)(new URL('/api/github/' + path, this.options.apiUrl), {
      method: post ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${session.credential}`, 'Content-Type': 'application/json' },
      body: post ? JSON.stringify(post) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    const body: unknown = await response.json().catch(() => undefined);
    if (!this.isCurrent(session)) throw Error('Your Lucidity account changed. Reopen Contributions.');
    if (!response.ok) throw Error('GitHub request failed. Try again.');
    const result = schema.safeParse(body);
    if (!result.success) throw Error('GitHub returned an unexpected response. Try again.');
    return result.data;
  }

  connection(accountId: string) {
    return this.request(this.session(accountId), 'connection', GitHubConnectionStatusSchema);
  }

  contributions(accountId: string, refresh: boolean) {
    return this.request(this.session(accountId), refresh ? 'contributions?refresh=1' : 'contributions', GitHubContributionsResponseSchema);
  }

  async connect(accountId: string) {
    const session = this.session(accountId);
    if (this.starting) throw Error('A GitHub connection is already starting.');
    this.starting = true;
    this.attempt = undefined;
    try {
      const { authorizationUrl } = await this.request(session, 'connect/start', GitHubConnectStartSchema, {});
      const authorization = new URL(authorizationUrl);
      if (authorization.origin !== 'https://github.com' || authorization.pathname !== '/login/oauth/authorize' ||
          authorization.username || authorization.password || authorization.searchParams.get('redirect_uri') !== GITHUB_CONNECT_REDIRECT)
        throw Error('The GitHub sign-in link was invalid. Try again.');
      const state = GitHubConnectCompleteSchema.shape.state.parse(authorization.searchParams.get('state'));
      this.attempt = { session, state, expiresAt: Date.now() + 10 * 60_000 };
      await this.options.openBrowser(authorization.href);
    } catch (error) {
      this.attempt = undefined;
      throw error;
    } finally {
      this.starting = false;
    }
  }

  async finishCallback(raw: string) {
    const callback = URL.canParse(raw) ? new URL(raw) : undefined;
    if (!callback || callback.username || callback.password || callback.hash ||
        `${callback.protocol}//${callback.host}${callback.pathname}` !== GITHUB_CONNECT_REDIRECT) return;

    const attempt = this.attempt;
    if (!attempt || callback.searchParams.get('state') !== attempt.state) return;
    this.attempt = undefined;
    const { session, expiresAt } = attempt;
    if (!this.isCurrent(session)) return;

    const payload = GitHubConnectCompleteSchema.safeParse({
      code: callback.searchParams.get('code'),
      state: callback.searchParams.get('state'),
    });
    if (callback.searchParams.has('error') || !payload.success || Date.now() >= expiresAt) {
      this.options.changed(session.accountId, 'GitHub sign-in was cancelled or expired. Try again.');
      return;
    }
    try {
      await this.request(session, 'connect/complete', GitHubConnectionSchema, payload.data);
      if (this.isCurrent(session)) this.options.changed(session.accountId);
    } catch {
      if (this.isCurrent(session)) this.options.changed(session.accountId, 'Could not connect GitHub. Try again.');
    }
  }
}
