import { z } from 'zod';
import {
  ChatReceiptSchema, VisibleMessagesSchema, HumanConversationSummarySchema, CreateGroupChatSchema, AddGroupChatMembersSchema, MessageSchema, MessageWithAuthorSchema, CreateMessageSchema,
  PublicUserSchema, PublicProfileSchema, HandleSchema, ConnectionWithUserSchema,
  SharedProjectSchema, UserOrganizationSchema, MessageReportSchema, ContentReportSchema,
  LucidInvocationSchema, LucidFollowupSchema, SaveLucidFollowupSchema, LucidSourceSchema, InvocationRoutingSchema, ROUTING_CONSENT_VERSION, hasLucidMention,
} from '@lucidity/shared';

const id = z.uuid(), identifier = z.object({ id }).strict();
const handle = z.object({ handle: HandleSchema }).strict();
const safety = z.object({ blockedByMe: z.boolean(), canMessage: z.boolean() });
const report = z.object({ id, status: z.string() });
const invocation = z.object({ invocation: LucidInvocationSchema });
const followupDetails = z.object({ followup: LucidFollowupSchema, references: z.array(z.object({ source: LucidSourceSchema, userId: id, name: z.string(), handle: z.string().nullable(), content: z.string() })), deliveryEnabled: z.boolean() });
const association = z.object({ scope: z.string().max(500), kind: z.enum(['link', 'learned']), repositoryId: z.string().max(200) });
const learning = z.object({ scopes: z.array(z.string()), associations: z.array(association) });
const contracts = {
  chatFollowup: { input: identifier, output: followupDetails },
  chatSaveFollowup: { input: identifier.extend({ changes: SaveLucidFollowupSchema }).strict(), output: followupDetails },
  chatFollowupAction: { input: identifier.extend({ commandId: id, revision: z.number().int().nonnegative(), action: z.enum(['cancel', 'resolve']) }).strict(), output: followupDetails },
  chatRouting: { input: identifier, output: invocation.extend({ routing: InvocationRoutingSchema.nullable(), learning: learning.nullable() }) },
  chatRoutingConsent: { input: z.void(), output: z.object({ granted: z.boolean() }) },
  chatRoutingSetConsent: { input: z.object({ granted: z.boolean() }).strict(), output: z.object({ granted: z.boolean() }) },
  chatRoutingChange: { input: identifier.extend({ commandId: id, revision: z.number().int().nonnegative(), repositoryId: z.string().min(1).max(200).optional() }).strict(), output: z.object({ routing: InvocationRoutingSchema }) },
  chatRoutingAssociation: { input: identifier.extend({ revision: z.number().int().nonnegative(), association, remove: z.boolean().optional() }).strict(), output: z.object({ learning }) },
  chatHandleAvailable: { input: handle, output: z.object({ available: z.boolean(), handle: z.string().optional(), reason: z.string().optional() }) },
  chatClaimHandle: { input: handle, output: z.object({ id, handle: HandleSchema }) },
  chatMe: { input: z.void(), output: z.object({ id, name: z.string(), handle: z.string().nullable(), avatarUrl: z.string().nullable() }) },
  chatList: { input: z.void(), output: z.array(HumanConversationSummarySchema) },
  chatOpen: { input: handle, output: z.object({ id, otherUser: PublicUserSchema, existing: z.boolean() }) },
  chatCreateGroup: { input: CreateGroupChatSchema, output: identifier },
  chatAddMembers: { input: AddGroupChatMembersSchema.extend({ id }), output: z.object({ added: z.number().int().nonnegative() }) },
  chatLeaveGroup: { input: identifier, output: z.void() },
  chatMessages: { input: z.object({ id, before: id.optional(), at: id.optional() }).strict(), output: z.array(MessageWithAuthorSchema) },
  // POST returns the saved row (also on an idempotent retry); GET joins author details.
  chatSend: { input: CreateMessageSchema.omit({ invokeLucid: true }).extend({ conversationId: id, id: z.uuidv7() }).strict(), output: MessageSchema },
  chatRead: { input: VisibleMessagesSchema.extend({ id }), output: z.object({ read: z.number() }) },
  chatTyping: { input: identifier, output: z.object({ notified: z.number() }) },
  chatReceipts: { input: identifier, output: z.array(ChatReceiptSchema) },
  chatConnections: { input: z.object({ kind: z.enum(['accepted', 'pending', 'outgoing']) }).strict(), output: z.array(ConnectionWithUserSchema) },
  chatConnect: { input: handle, output: ConnectionWithUserSchema },
  chatAccept: { input: identifier, output: ConnectionWithUserSchema },
  chatDecline: { input: identifier, output: z.void() },
  chatRemove: { input: identifier, output: z.void() },
  chatProfile: { input: handle.extend({ id: id.optional() }).strict(), output: PublicProfileSchema },
  chatFindPerson: { input: handle, output: PublicProfileSchema.nullable() },
  chatProjects: { input: handle, output: z.array(SharedProjectSchema) },
  chatOrganizations: { input: handle, output: z.array(UserOrganizationSchema) },
  chatSafety: { input: identifier, output: safety },
  chatBlock: { input: identifier, output: safety },
  chatUnblock: { input: identifier, output: z.void() },
  chatBlocks: { input: z.void(), output: z.array(z.object({ userId: id, handle: z.string().nullable(), name: z.string().nullable() })) },
  chatReport: { input: MessageReportSchema.strict(), output: report },
  chatReportProfile: { input: ContentReportSchema.extend({ contentType: z.literal('profile') }).strict(), output: report },
  chatPrivateReply: { input: identifier, output: invocation.extend({ response: z.string().nullable() }) },
  chatStopLucid: { input: identifier, output: invocation },
  chatShareReply: { input: identifier.extend({ content: z.string().trim().min(1).max(100_000) }).strict(), output: invocation },
};
export type ChatRequests = { [K in keyof typeof contracts]: {
  input: z.input<(typeof contracts)[K]['input']>; output: z.output<(typeof contracts)[K]['output']>;
} };
export const chatMethods = new Set(Object.keys(contracts));

export const ChatEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('group_changed'), conversationId: id }),
  z.object({ type: z.literal('message'), conversationId: id, message: MessageWithAuthorSchema }),
  z.object({ type: z.literal('typing'), conversationId: id, userId: id, handle: z.string().nullable() }),
  z.object({ type: z.literal('read'), conversationId: id, byUserId: id, messageIds: z.array(id), at: z.string() }),
]);
export type ChatEvent = z.infer<typeof ChatEventSchema>;

function parseChatResponse<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw Error('Chat received an unexpected response. Try again.');
  return parsed.data;
}

/** Account credentials, URL selection and response validation stay outside the renderer. */
export class ChatService {
  constructor(private readonly options: {
    apiUrl: string;
    session: () => { accountId: string; credential: string } | undefined;
    fetch?: typeof fetch;
  }) {}

  async call(method: string, value: unknown): Promise<unknown> {
    if (!Object.hasOwn(contracts, method)) throw Error('Unsupported chat operation.');
    const contract = contracts[method as keyof ChatRequests];
    const parsed = contract.input.parse(value);
    const input = (parsed ?? {}) as Record<string, unknown>;
    const session = this.options.session();
    if (!session) throw Error('Sign in to use Chat.');
    const request = async (path: string, verb = 'GET', body?: unknown, allowMissing = false) => {
      if (this.options.session()?.credential !== session.credential || this.options.session()?.accountId !== session.accountId)
        throw Error('Your account changed. Reopen Chat.');
      const response = await (this.options.fetch ?? fetch)(new URL(path, this.options.apiUrl), {
        method: verb, headers: { Authorization: `Bearer ${session.credential}`, 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: 'error', signal: AbortSignal.timeout(30_000),
      });
      const result = response.status === 204 ? undefined : await response.json().catch(() => undefined);
      const current = this.options.session();
      if (current?.accountId !== session.accountId || current?.credential !== session.credential)
        throw Error('Your account changed. Reopen Chat.');
      if (allowMissing && response.status === 404) return null;
      if (!response.ok) throw Error(typeof result?.error === 'string' ? result.error.slice(0, 500) : `Chat request failed (${response.status}). Try again.`);
      return result;
    };
    const person = `/api/users/by-handle/${encodeURIComponent(String(input.handle))}`;
    const thread = `/api/conversations/${input.id}`;
    let result: unknown;
    switch (method) {
      case 'chatFollowup': result = await request(`/api/lucid/followups/${input.id}`); break;
      case 'chatSaveFollowup': result = await request(`/api/lucid/followups/${input.id}`, 'PUT', input.changes); break;
      case 'chatFollowupAction': { const { id, ...body } = input; result = await request(`/api/lucid/followups/${id}`, 'POST', body); break; }
      case 'chatRouting': result = await request(`/api/repository-routing/${input.id}`); break;
      case 'chatRoutingConsent': result = await request('/api/repository-routing/consent'); break;
      case 'chatRoutingSetConsent': result = await request('/api/repository-routing/consent', 'POST', { granted: input.granted, version: ROUTING_CONSENT_VERSION }); break;
      case 'chatRoutingChange': { const { id, ...body } = input; result = await request(`/api/repository-routing/${id}/change`, 'POST', { ...body, reason: input.repositoryId ? 'The invoking user selected this repository.' : 'The invoking user requested repository selection again.' }); break; }
      case 'chatRoutingAssociation': result = await request(`/api/repository-routing/${input.id}/association`, 'POST', { ...(input.association as object), revision: input.revision, remove: input.remove }); break;
      case 'chatHandleAvailable': result = await request(`/api/users/handle-available?handle=${encodeURIComponent(String(input.handle))}`); break;
      case 'chatClaimHandle': result = await request('/api/users/me/handle', 'PATCH', input); break;
      case 'chatMe': result = await request('/api/users/me'); break;
      case 'chatList': result = await request('/api/conversations?groups=true'); break;
      case 'chatOpen': result = await request('/api/conversations', 'POST', input); break;
      case 'chatCreateGroup': result = await request('/api/conversations/groups', 'POST', input); break;
      case 'chatAddMembers': result = await request(`${thread}/members`, 'POST', { memberIds: input.memberIds }); break;
      case 'chatLeaveGroup': result = await request(`${thread}/members/me`, 'DELETE'); break;
      case 'chatMessages': {
        const query = new URLSearchParams();
        if (input.before) query.set('before', String(input.before));
        if (input.at) query.set('at', String(input.at));
        result = await request(`${thread}/messages?${query}`); break;
      }
      case 'chatSend': {
        const { conversationId, ...body } = input;
        let invokeLucid = false;
        if (body.joinedVersion === undefined && hasLucidMention(String(input.content))) {
          const identity = parseChatResponse(z.object({ available: z.boolean() }), await request('/api/lucid/identity'));
          if (!identity.available) throw Error('Lucid is not available in chat yet. Your message has not been sent. Try again later.');
          invokeLucid = true;
        }
        result = await request(`/api/conversations/${conversationId}/messages`, 'POST', { ...body, invokeLucid }); break;
      }
      case 'chatRead': result = await request(`${thread}/read-visible`, 'POST', { messageIds: input.messageIds }); break;
      case 'chatTyping': result = await request(`${thread}/typing`, 'POST'); break;
      case 'chatReceipts': result = await request(`${thread}/receipts`); break;
      case 'chatConnections': result = await request(`/api/connections${input.kind === 'accepted' ? '' : `/${input.kind}`}`); break;
      case 'chatConnect': result = await request('/api/connections', 'POST', input); break;
      case 'chatAccept': result = await request(`/api/connections/${input.id}/accept`, 'POST'); break;
      case 'chatDecline': result = await request(`/api/connections/${input.id}/decline`, 'POST'); break;
      case 'chatRemove': result = await request(`/api/connections/${input.id}`, 'DELETE'); break;
      case 'chatFindPerson': result = await request(person, 'GET', undefined, true); break;
      case 'chatProfile': {
        result = await request(person);
        if (input.id && parseChatResponse(PublicProfileSchema, result).id !== input.id) throw Error('This handle now belongs to someone else.');
        break;
      }
      case 'chatProjects': result = await request(`${person}/shared-projects`); break;
      case 'chatOrganizations': result = await request(`${person}/organizations`); break;
      case 'chatSafety': result = await request(`/api/messaging-safety/users/${input.id}`); break;
      case 'chatBlock': result = await request(`/api/messaging-safety/blocks/${input.id}`, 'PUT'); break;
      case 'chatUnblock': result = await request(`/api/messaging-safety/blocks/${input.id}`, 'DELETE'); break;
      case 'chatBlocks': result = await request('/api/messaging-safety/blocks'); break;
      case 'chatReport': result = await request('/api/messaging-safety/reports', 'POST', input); break;
      case 'chatReportProfile': result = await request('/api/messaging-safety/content-reports', 'POST', input); break;
      case 'chatPrivateReply': result = await request(`/api/lucid/invocations/${input.id}`); break;
      case 'chatStopLucid': result = await request(`/api/lucid/invocations/${input.id}`, 'POST', { action: 'stop' }); break;
      case 'chatShareReply': result = await request(`/api/lucid/invocations/${input.id}`, 'POST', { action: 'share', content: input.content }); break;
    }
    return parseChatResponse<unknown>(contract.output, result);
  }
}
