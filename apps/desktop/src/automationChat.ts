import { computerAvailability } from '@lucidity/shared';
import type { RoomClientEvent } from '@lucidity/shared/room-client';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import type { ConnectionView, HostEvent } from './protocol.js';
import type { WorkbenchConnection } from './workbench.js';

export const automationScope = (view: ConnectionView) =>
  view.auth === 'signed-in' && view.account && view.presence?.computer
    ? JSON.stringify([view.account.id, view.presence.computer.id]) : undefined;

const idleLimit = 3 * 24 * 60 * 60 * 1000;
const context = z.object({ sessionId: z.string().min(1), updatedAt: z.number() });
export function automationResume(saved: z.infer<typeof context> | undefined, now = Date.now()) {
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

const pending = z.object({ id: z.uuidv7(), seq: z.number().int().nonnegative(), text: z.string(), sessionId: z.string().optional() });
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
    return { ...thread, messages, pending: undefined, context: sessionId ? { sessionId, updatedAt: now } : undefined };
  }
  if (frame.type === 'error' || frame.type === 'cancelled') return { ...thread, pending: undefined,
    error: frame.type === 'cancelled' ? 'Request stopped.' : frame.message ?? 'Automation request could not finish.' };
  return { ...thread, pending: next };
}

/** The question a saved automation row puts in the composer, shaped by what the row shows. */
export function automationRowPrompt(name: string, status: string, kind: 'job' | 'webhook' = 'job') {
  if (kind === 'webhook') return status === 'Needs secret' ? `How do I add the signing secret for ${name}?`
    : status === 'Awaiting test' ? `How do I test ${name}?`
    : `What does ${name} do, and what sends it events?`;
  return status === 'Failed' ? `Why did ${name} fail, and how do I fix it?`
    : status === 'Needs review' ? `What needs review in ${name}?`
    : `What does ${name} do, and when does it run next?`;
}

/** A row click adds its question to whatever is already in the composer. */
export const appendToDraft = (draft: string | undefined, text: string) => draft?.trim() ? `${draft.replace(/\s+$/, '')}\n${text}` : text;

/** Keeps the panel about automations without refusing anything else. */
export const automationPrompt = (text: string) => [
  'You are answering in the Automations panel of Lucidity.',
  'Open every reply with a sentence about automations: understanding an existing one, creating a new one, or troubleshooting one.',
  'For a greeting or an unrelated message, answer it briefly and then steer back to what you can do with automations. Never refuse a request because it is not about automations.',
  'Use the Lucidity automation tools for this request. Ask which repository to use if one is needed. Keep signing secrets out of chat.',
].join(' ') + `\n\n${text}`;

const target = z.object({ scope: z.string().max(512), id: z.uuidv7() });
const sendInput = target.extend({ text: z.string().trim().min(1).max(7600), resume: z.string().min(1).max(300).optional() }).strict();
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
    const { id, scope, text, resume } = sendInput.parse(input);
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
      client.send({ id, kind: 'ask', stream: true, queue: true, resume,
        prompt: automationPrompt(text) });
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
