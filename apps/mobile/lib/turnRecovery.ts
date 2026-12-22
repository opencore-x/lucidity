import type { AskMessage } from '@/hooks/useLucidAsk';
import { interruptTurn, isActiveTurn, isPendingTurn } from './chat-transcript';

const TURN_LOG_AGE_MS = 24 * 60 * 60 * 1000;

export function hasTurnBody(message: AskMessage): boolean {
  return !!message.text || !!message.tools?.length || !!message.artifacts?.length || !!message.attachments?.length;
}

/** Rebuild a legacy partial on its first saved frame. Call before advancing the
 * sequence; keeping this pure also handles repeated React state updaters safely.
 * A history snapshot that already advanced the cursor must never be cleared. */
export function prepareTurnReplay(reset: boolean): (message: AskMessage) => AskMessage {
  return message => reset && !message.lastSeq
    ? { ...message, text: '', tools: [], artifacts: [], attachments: [] }
    : message;
}

/** Receipt IDs survive a relaunch even after the short-lived turn log expires:
 * workspace history can still reconcile the same run. Message IDs are not always l-<time>. */
function withinTurnLog(message: AskMessage, now: number): boolean {
  const localTime = /^l-(\d+)$/.exec(message.id)?.[1];
  const uuidTime = /^[\da-f]{8}-[\da-f]{4}-7[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(message.requestId ?? '')
    ? parseInt(message.requestId!.slice(0, 13).replace('-', ''), 16) : undefined;
  const startedAt = message.startedAt ?? (localTime ? Number(localTime) : uuidTime);
  return startedAt === undefined || now - startedAt < TURN_LOG_AGE_MS;
}

export function restoreCachedTurn(message: AskMessage, now = Date.now()): AskMessage | undefined {
  if (message.role !== 'lucid') return message;
  if (message.state === 'queued' && !message.requestId)
    return { ...message, state: 'error', note: 'Not sent — Lucidity restarted.' };
  if (isActiveTurn(message) || isPendingTurn(message)) {
    if (message.requestId && withinTurnLog(message, now)) return interruptTurn(message);
    // Keep the receipt and partial content for the durable history read, including empty runs.
    return message.requestId || hasTurnBody(message) ? { ...message, state: 'incomplete' } : undefined;
  }
  if (message.state === 'error' && !hasTurnBody(message)) return undefined;
  return message;
}

/** A partial answer is just as recoverable as a blank one. Settled candidates are
 * attempted once per foreground/connection by the caller; this never authorizes a resend. */
export function needsReplyRecovery(message: AskMessage, now = Date.now()): boolean {
  if (message.role !== 'lucid' || !message.requestId || message.observed || message.linkedAgentReply ||
    hasSavedReplyOutcome(message)) return false;
  if (isActiveTurn(message) || isPendingTurn(message)) return true;
  return withinTurnLog(message, now) && (message.state === 'incomplete' ||
    ((message.state === 'done' || message.state === 'cancelled') && !hasTurnBody(message)));
}

export function hasSavedReplyOutcome(message: AskMessage): boolean {
  return !!message.replySourceId &&
    (message.state === 'done' || message.state === 'error' || message.state === 'cancelled');
}

/** A replay timer can expire after a history page has already supplied the result. */
export function settleReplyRecovery(message: AskMessage): AskMessage {
  return isActiveTurn(message) || isPendingTurn(message) ? { ...message, state: 'incomplete' } : message;
}

export function isIncompleteReply(message: AskMessage): boolean {
  return message.role === 'lucid' && !message.linkedAgentReply &&
    (message.state === 'interrupted' || message.state === 'incomplete');
}
