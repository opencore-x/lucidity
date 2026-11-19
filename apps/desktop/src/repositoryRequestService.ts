import { z } from 'zod';
import { RepositoryInboxSchema, RepositoryRequestInputSchema, RepositoryDestinationInputSchema, RepositoryRequestApprovalSchema, RepositoryPendingCountSchema, type RepositoryInbox } from '@lucidity/shared';
export interface RepositoryRequestMethods {
  repositoryInbox: { input: undefined; output: RepositoryInbox };
  repositoryPendingCount: { input: undefined; output: { pending: number } };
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
    const value = response.status === 204 ? undefined : await response.json();
    const current = this.options.session();
    if (current?.accountId !== session.accountId || current?.credential !== session.credential) throw Error('Your account changed. Reopen requests.');
    if (!response.ok) throw Error(typeof value?.error === 'string' ? value.error : 'Requests are unavailable. Update the API and try again.');
    return value;
  }
  async inbox() { return RepositoryInboxSchema.parse(await this.request()); }
  async pendingCount() { return RepositoryPendingCountSchema.parse(await this.request('/pending')); }
  async act(value: unknown) {
    const action = ActionSchema.parse(value);
    if (action.action === 'send') await this.request('', 'POST', action.input);
    if (action.action === 'share') await this.request('/destinations', 'PUT', action.input);
    if (action.action === 'approve') await this.request(`/${action.id}/approve`, 'POST', action.input);
    if (action.action === 'close') await this.request(`/${action.id}/close`, 'POST');
  }
}
