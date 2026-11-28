import { z } from 'zod';
import { RepositoryInboxSchema, RepositoryRequestInputSchema, RepositoryDestinationInputSchema, RepositoryRequestApprovalSchema, RepositoryPendingCountSchema, RequestImagesSchema, type RequestImage, type RepositoryInbox, type RepositoryPendingCount } from '@lucidity/shared';
export interface RepositoryRequestMethods {
  repositoryInbox: { input: undefined; output: RepositoryInbox };
  repositoryPendingCount: { input: undefined; output: RepositoryPendingCount };
  repositoryRequestImages: { input: { id: string }; output: RequestImage[] };
  repositoryRequestAction: { input: RepositoryRequestAction; output: void };
}
const ActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('send'), input: RepositoryRequestInputSchema }).strict(),
  z.object({ action: z.literal('share'), input: RepositoryDestinationInputSchema }).strict(),
  z.object({ action: z.literal('approve'), id: z.uuidv7(), input: RepositoryRequestApprovalSchema }).strict(),
  z.object({ action: z.literal('close'), id: z.uuidv7() }).strict(),
]);
export type RepositoryRequestAction = z.infer<typeof ActionSchema>;
export class RepositoryRequestService {
  constructor(private readonly options: { apiUrl: string; session: () => { accountId: string; credential: string } | undefined; fetch?: typeof fetch }) {}
  private async request(path = '', method = 'GET', body?: unknown) {
    const session = this.options.session();
    if (!session) throw Error('Sign in to use repository requests.');
    const response = await (this.options.fetch ?? fetch)(new URL(`/api/agent-requests${path}`, this.options.apiUrl), {
      method, signal: AbortSignal.timeout(15_000), redirect: 'error', headers: { Authorization: `Bearer ${session.credential}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    // Older APIs and proxies can return plain text (for example, "404 Not Found").
    // Keep those bodies out of the UI, but retain structured application errors.
    let value: unknown;
    if (response.status !== 204) {
      try { value = await response.json(); }
      catch { /* The status below supplies a useful error even without JSON. */ }
    }
    const current = this.options.session();
    if (current?.accountId !== session.accountId || current?.credential !== session.credential) throw Error('Your account changed. Reopen requests.');
    if (!response.ok) {
      const failure = z.object({ error: z.string() }).safeParse(value);
      if (failure.success) throw Error(failure.data.error);
      if (response.status === 401) throw Error('Sign in again to use repository requests.');
      if (response.status === 404) throw Error('Repository requests are not available on this server yet. Update the Lucidity API, then try again.');
      throw Error('Couldn’t load repository requests. Try again in a moment.');
    }
    if (response.status !== 204 && value === undefined) throw Error('The server returned an unreadable response. Try again in a moment.');
    return value;
  }
  private async read<T>(schema: z.ZodType<T>, path = ''): Promise<T> {
    const result = schema.safeParse(await this.request(path));
    if (!result.success) throw Error('Repository requests need a compatible Lucidity app and API. Update them, then try again.');
    return result.data;
  }
  async inbox() { return this.read(RepositoryInboxSchema); }
  async pendingCount() { return this.read(RepositoryPendingCountSchema, '/pending'); }
  async images(value: unknown) {
    const { id } = z.object({ id: z.uuidv7() }).strict().parse(value);
    return this.read(RequestImagesSchema, `/${id}/images`);
  }
  async act(value: unknown) {
    const action = ActionSchema.parse(value);
    if (action.action === 'send') await this.request('', 'POST', action.input);
    if (action.action === 'share') await this.request('/destinations', 'PUT', action.input);
    if (action.action === 'approve') await this.request(`/${action.id}/approve`, 'POST', action.input);
    if (action.action === 'close') await this.request(`/${action.id}/close`, 'POST');
  }
}
