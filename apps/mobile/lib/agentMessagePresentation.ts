import type { AgentHandoff } from '@lucidity/shared';
import type { AskMessage } from '@/hooks/useLucidAsk';

export const AGENT_PREVIEW_LINES = 10;

/** UUIDv7 records creation time, so reconnecting never makes an old handoff look new. */
export function agentMessageTime(requestId?: string): number | undefined {
  if (!requestId || !/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) return undefined;
  return parseInt(requestId.slice(0, 8) + requestId.slice(9, 13), 16);
}

/** Keep wording aligned with desktop/src/messageTime.ts. */
export function relativeMessageTime(at: number, now: number): string {
  const minutes = Math.max(0, Math.floor((now - at) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

export function agentMessageMeta(handoff: AgentHandoff, at: number | undefined, now: number): string {
  const origin = handoff.continuationOf ? `Linked continuation · ${handoff.sender}`
    : handoff.kind === 'team-request' ? `Agent · ${handoff.sender} · Approved by ${handoff.approvedBy?.name ?? 'you'}`
    : `Agent · ${handoff.sender}`;
  return at !== undefined && Number.isFinite(at) ? `${origin} · ${relativeMessageTime(at, now)}` : origin;
}

const outcomes = ['Reply received', 'Cancelled', 'Could not finish'] as const;
const continuationNotice = /^(Another agent replied|A request to another agent was cancelled|Another agent could not finish): ("(?:[^"\\]|\\.)*"), request ([\da-f-]+)(?: \(round \d+ of \d+, first request [\da-f-]+\))?\.$/;

/** Display-only projection. The saved text still backs Copy, exports and message sources. */
export function agentCardContent(message: Pick<AskMessage, 'linkedAgentReply' | 'linkedAgentHandoffId' | 'text' | 'agentHandoff'>) {
  if (message.linkedAgentReply) {
    const split = message.text.indexOf('\n\n');
    if (message.linkedAgentHandoffId && split > 0) {
      const label = message.text.slice(0, split);
      if (outcomes.some(outcome => label.endsWith(` · ${outcome}`))) {
        return { label, body: message.text.slice(split + 2) };
      }
    }
    return { label: 'Agent report', body: message.text };
  }

  const handoff = message.agentHandoff;
  if (!handoff) return undefined;
  // The daemon also attaches continuationOf to a person's authorized next action. Only its
  // generated envelope, carrying the same request ID, can be replaced by an attribution row.
  const notice = handoff.sender === 'Lucidity' && handoff.continuationOf && handoff.message === message.text
    ? continuationNotice.exec(message.text) : null;
  if (notice && notice[3] === handoff.continuationOf) {
    try {
      const sender = (JSON.parse(notice[2]) as string).trim() || 'Worker';
      const status = notice[1] === 'Another agent replied' ? outcomes[0]
        : notice[1] === 'A request to another agent was cancelled' ? outcomes[1] : outcomes[2];
      return { label: `${sender} · ${status}`, labelPrefix: 'Linked continuation', body: '' };
    } catch {
      // Keep an unfamiliar saved envelope readable as its original message.
    }
  }
  return { body: message.text };
}

/** Fold repeated report cards in the iPhone transcript without removing saved messages. */
export function distinctAgentReports(messages: AskMessage[]): AskMessage[] {
  const seen = new Set<string>();
  const visible: AskMessage[] = [];
  for (const message of messages) {
    if (message.linkedAgentReply && message.linkedAgentHandoffId) {
      const key = `${message.linkedAgentHandoffId}:${message.text}`;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    visible.push(message);
  }
  return visible;
}
