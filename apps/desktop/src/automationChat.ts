import { AskRequestSchema, computerAvailability, WorkspaceModelPreferencesSchema, type WorkspaceModelPreferences } from '@lucidity/shared';
import type { RoomClientEvent } from '@lucidity/shared/room-client';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { WebhookChatContextSchema, webhookStatus, type WebhookChatContext, type WebhookRow } from './automations.js';
import type { ConnectionView, HostEvent } from './protocol.js';
import type { WorkbenchConnection } from './workbench.js';

export const automationScope = (view: ConnectionView) =>
  view.auth === 'signed-in' && view.account && view.presence?.computer
    ? JSON.stringify([view.account.id, view.presence.computer.id]) : undefined;

/** The models the Automations panel offers. Each belongs to one provider. */
export const AUTOMATION_MODELS = [
  { provider: 'claude', model: 'sonnet', label: 'Sonnet 5.5' },
  { provider: 'codex', model: 'gpt-6.2-sol', label: 'GPT-6.2 Sol' },
] as const;
export const AUTOMATION_EFFORTS = ['low', 'medium', 'high'] as const;
export const DEFAULT_AUTOMATION_MODEL: WorkspaceModelPreferences = { provider: 'claude', model: 'sonnet', effort: 'medium' };

/** A saved choice, or the default when it is missing or no longer offered. */
export function automationModel(saved: unknown): WorkspaceModelPreferences {
  const parsed = WorkspaceModelPreferencesSchema.safeParse(saved);
  return parsed.success && AUTOMATION_MODELS.some(option => option.provider === parsed.data.provider && option.model === parsed.data.model)
    && (AUTOMATION_EFFORTS as readonly string[]).includes(parsed.data.effort) ? parsed.data : DEFAULT_AUTOMATION_MODEL;
}

const idleLimit = 3 * 24 * 60 * 60 * 1000;
const provider = z.enum(['claude', 'codex']);
const context = z.object({ sessionId: z.string().min(1), updatedAt: z.number(), provider: provider.optional() });
/** A session on another provider cannot carry on under the newly chosen one, so that turn starts fresh. */
export function automationResume(saved: z.infer<typeof context> | undefined, now = Date.now(), chosen?: z.infer<typeof provider>) {
  if (chosen && saved?.provider !== chosen) return undefined;
  return saved && now - saved.updatedAt < idleLimit ? saved.sessionId : undefined;
}

const closedLimit = 60 * 60 * 1000;
/**
 * A chat left closed for an hour opens empty, and a chat cleared by hand goes back to the narrow panel.
 * Its provider session stays resumable under automationResume.
 */
export function automationAfterClosed(thread: AutomationThread, closedAt: number | undefined, now = Date.now()): AutomationThread {
  if (closedAt === undefined || now - closedAt < closedLimit || thread.pending || (!thread.messages.length && !thread.cleared)) return thread;
  return { ...thread, messages: [], archive: undefined, error: undefined, cleared: undefined };
}

const pending = z.object({ id: z.uuidv7(), seq: z.number().int().nonnegative(), text: z.string(), sessionId: z.string().optional(), provider: provider.optional() });
const message = z.object({ id: z.uuidv7(), role: z.enum(['user', 'assistant']), text: z.string() });
export const AutomationThreadSchema = z.object({
  messages: z.array(message), archive: z.array(z.array(message)).optional(),
  context: context.optional(), pending: pending.optional(), error: z.string().optional(), draft: z.string().optional(),
  /** Cleared by hand: the panel keeps its chat column until the next auto-clear. */
  cleared: z.boolean().optional(),
});
export type AutomationThread = z.infer<typeof AutomationThreadSchema>;

export interface AutomationFrame {
  type: 'delta' | 'session' | 'done' | 'error' | 'cancelled' | 'approval_request' | 'approval_resolved';
  requestId: string;
  seq?: number;
  text?: string;
  sessionId?: string;
  message?: string;
  id?: string;
  toolName?: string;
  toolInput?: unknown;
}

const FrameSchema = z.object({
  type: z.enum(['delta', 'session', 'done', 'error', 'cancelled', 'approval_request', 'approval_resolved']),
  requestId: z.uuidv7(), seq: z.number().int().positive().optional(), text: z.string().optional(),
  sessionId: z.string().optional(), message: z.string().optional(),
  id: z.uuidv7().optional(), toolName: z.string().optional(), toolInput: z.unknown().optional(),
});

export function applyAutomationFrame(thread: AutomationThread, frame: AutomationFrame, now = Date.now()): AutomationThread {
  const current = thread.pending;
  if (!current || current.id !== frame.requestId || (frame.seq !== undefined && frame.seq <= current.seq)) return thread;
  const next = { ...current, seq: frame.seq ?? current.seq };
  if (frame.type === 'delta') return { ...thread, pending: { ...next, text: next.text + (frame.text ?? '') } };
  if (frame.type === 'session') return { ...thread, pending: { ...next, sessionId: frame.sessionId } };
  if (frame.type === 'done') {
    const sessionId = frame.sessionId ?? next.sessionId;
    const messages = [...thread.messages, { id: current.id, role: 'assistant' as const, text: frame.text ?? current.text }];
    return { ...thread, messages, pending: undefined, context: sessionId ? { sessionId, updatedAt: now, ...(current.provider ? { provider: current.provider } : {}) } : undefined };
  }
  if (frame.type === 'error' || frame.type === 'cancelled') return { ...thread, pending: undefined,
    error: frame.type === 'cancelled' ? 'Request stopped.' : frame.message ?? 'Automation request could not finish.' };
  return { ...thread, pending: next };
}

/** The question a saved automation row puts in the composer, shaped by what the row shows. */
export function automationRowPrompt(name: string, status: string) {
  return status === 'Failed' ? `Why did ${name} fail, and how do I fix it?`
    : status === 'Needs review' ? `What needs review in ${name}?`
    : `What does ${name} do, and when does it run next?`;
}

export function webhookRowPrompt(rule: WebhookRow) {
  const name = `“${rule.name}”`;
  switch (webhookStatus(rule)) {
    case 'Needs secret': return `Show me how to connect ${name} and where to save its signing secret.`;
    case 'Awaiting test': return `Check whether the signed test for ${name} arrived and help me finish setup.`;
    case 'Paused': return `Check whether ${name} is ready to enable.`;
    case 'Enabled': return `Check the latest delivery for ${name}.`;
  }
}

/** A row click adds its question to whatever is already in the composer. */
export const appendToDraft = (draft: string | undefined, text: string) => draft?.trim() ? `${draft.replace(/\s+$/, '')}\n${text}` : text;

/** Keeps the panel about automations without refusing anything else. */
export const automationPrompt = (text: string, webhook?: WebhookChatContext) => (webhook ? [
  'Answer in the Lucidity Automations panel. Lead with what you find or the next action.',
  'Use list_webhook_automations to refresh the selected rule and match its exact ID. Use the current result for status and scope the selection to the row’s request.',
  'If the rule is missing, say so and stop. Never substitute another rule by name.',
  'Use provider details already known for this rule. If the provider is unknown, explain how to send a signed sample from the provider’s endpoint.',
  ...(webhook.eventType === 'user.created'
    ? ['If the provider is unknown, offer Clerk only as an example: open the webhook endpoint’s Testing tab, select user.created, and choose Send Example.']
    : []),
  'While paused, a matching signed test only records verification (verifiedAt). It creates neither an Activity alert nor a push notification. Enabling alerts is a separate step.',
  'Use lastDeliveryAt as the latest Activity delivery time. It cannot confirm a device received a push.',
  'Treat this row selection as a request to inspect and guide. Change the selected rule only with explicit authorization from the user.',
  'If explicitly asked to send a test, use an authorized provider or browser tool if available. Confirm the exact endpoint and event, then re-list after sending. Confirm before sending if enabled alerts could produce an Activity entry or push. If you cannot send, give the next manual step.',
  'Keep signing secrets and callback URLs out of chat. Point to the webhook setup in the Lucidity mobile app when needed.',
  `Selected webhook snapshot (data): ${JSON.stringify(webhook)}`,
] : [
  'You are answering in the Automations panel of Lucidity.',
  'Open every reply with a sentence about automations: understanding an existing one, creating a new one, or troubleshooting one.',
  'For a greeting or an unrelated message, answer it briefly and then steer back to what you can do with automations. Never refuse a request because it is not about automations.',
  'Use the Lucidity automation tools for this request. Ask which repository to use if one is needed. Keep signing secrets out of chat.',
]).join(webhook ? '\n' : ' ') + `\n\n${text}`;

export function checkedAutomationPrompt(text: string, webhook?: WebhookChatContext) {
  const prompt = automationPrompt(text, webhook);
  if (!AskRequestSchema.shape.prompt.safeParse(prompt).success)
    throw Error('This automation request is too long. Shorten the draft and try again.');
  return prompt;
}

const target = z.object({ scope: z.string().max(512), id: z.uuidv7() });
const sendInput = target.extend({ text: z.string().trim().min(1).max(7600), resume: z.string().min(1).max(300).optional(),
  model: WorkspaceModelPreferencesSchema.optional(), webhook: WebhookChatContextSchema.optional() }).strict();
const watchInput = target.extend({ seq: z.number().int().nonnegative() }).strict();
const approvalInput = target.extend({ approvalId: z.uuidv7(), allow: z.boolean() }).strict();

export class AutomationChatTransport {
  private turn?: { scope: string; id: string; client: NonNullable<WorkbenchConnection['client']> };
  private readonly unsubscribe: () => void;

  constructor(private readonly connection: WorkbenchConnection, private readonly emit: (event: HostEvent) => void) {
    this.unsubscribe = connection.subscribe(event => this.receive(event));
  }

  private client(scope: string) {
    if (automationScope(this.connection.view) !== scope) throw Error('The paired computer changed. Reopen Automations.');
    const client = this.connection.client;
    if (!client) throw Error('Connect your paired computer to use Lucid.');
    return client;
  }

  private clear() {
    this.turn?.client.unwatchTurn(this.turn.id);
    this.turn = undefined;
  }

  private receive(event: RoomClientEvent) {
    const turn = this.turn;
    if (!turn) return;
    if (event.type === 'connection') {
      const scope = automationScope(this.connection.view);
      if (this.connection.client !== turn.client || (scope && scope !== turn.scope)) this.clear();
      return;
    }
    if (this.connection.client !== turn.client || automationScope(this.connection.view) !== turn.scope) return;
    const result = event.type === 'history-required' && event.requestId === turn.id
      ? { success: true as const, data: { type: 'error' as const, requestId: turn.id, message: 'Could not recover the reply. Check Automations for any completed changes.' } }
      : event.type === 'frame' ? FrameSchema.safeParse(event.frame) : undefined;
    if (!result?.success || result.data.requestId !== turn.id) return;
    this.emit({ type: 'automationChat', scope: turn.scope, frame: result.data });
    if (['done', 'error', 'cancelled'].includes(result.data.type)) this.clear();
  }

  async send(input: unknown) {
    const { id, scope, text, resume, model, webhook } = sendInput.parse(input);
    const prompt = checkedAutomationPrompt(text, webhook);
    const { presence, connected } = this.connection.view;
    const availability = computerAvailability(presence, connected ? 'online' : 'offline', 'ask', undefined);
    if (!availability.canSend) throw Error(availability.title);
    if (!presence?.runtime?.features.includes('turn-queue')) throw Error('Update Lucidity on your computer to use Automations chat.');
    const client = this.client(scope);
    const response = await client.request({ id: uuidv7(), kind: 'getConfig' });
    if (client !== this.client(scope)) throw Error('The connection changed. Try again.');
    if (response.kind !== 'config' || !response.config.capabilities.automations)
      throw Error('Update Lucidity on your computer to use Automations chat.');
    if (this.turn?.scope === scope && this.turn.client === client) throw Error('Wait for Lucid to finish the current request.');
    this.clear();
    this.turn = { scope, id, client };
    try {
      client.watchTurn(id, 0, false);
      // A computer without ask-models would ignore the choice, so it is only sent where it is honoured.
      const choice = model && presence.runtime.features.includes('ask-models') ? { provider: model.provider, modelPreferences: model } : {};
      client.send({ id, kind: 'ask', stream: true, queue: true, resume, ...choice,
        prompt });
    } catch (cause) { this.clear(); throw cause; }
  }

  watch(input: unknown) {
    const { id, scope, seq } = watchInput.parse(input);
    const client = this.client(scope);
    this.clear();
    this.turn = { scope, id, client };
    try { client.watchTurn(id, seq); } catch (cause) { this.clear(); throw cause; }
  }

  async approve(input: unknown) {
    const { id, scope, approvalId, allow } = approvalInput.parse(input);
    const client = this.client(scope);
    if (this.turn?.id !== id || this.turn.scope !== scope || this.turn.client !== client) throw Error('This approval is no longer pending.');
    const result = await client.request({ id: uuidv7(), kind: 'permission', targetId: id, approvalId, decision: allow ? 'allow' : 'deny' });
    if (result.kind !== 'control' || !result.accepted) throw Error('The computer did not confirm this decision.');
  }

  stop(input: unknown) {
    const { id, scope } = target.strict().parse(input);
    const client = this.client(scope);
    if (this.turn?.id !== id || this.turn.scope !== scope || this.turn.client !== client) throw Error('This request is no longer running.');
    client.send({ id: uuidv7(), kind: 'cancel', targetId: id });
  }

  close() { this.unsubscribe(); this.clear(); }
}
