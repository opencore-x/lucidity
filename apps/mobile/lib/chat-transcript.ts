import type { AskMessage } from '@/hooks/useLucidAsk';

/** A history snapshot can arrive before the UI flushes its buffered live tokens. */
export function appendTurnDeltas(message: AskMessage, chunks: { text: string; seq?: number }[], prepare = (value: AskMessage) => value): AskMessage {
  const unseen = chunks.filter((chunk) => chunk.seq === undefined || chunk.seq > (message.lastSeq ?? 0));
  if (!unseen.length) return message;
  const current = prepare(message);
  return { ...current, text: current.text + unseen.map((chunk) => chunk.text).join(''),
    state: 'streaming', note: undefined, lastSeq: unseen.at(-1)?.seq ?? current.lastSeq };
}

/** A connection gap does not finish a turn. Keep activity and Stop available while recovering. */
export function isActiveTurn(message: AskMessage): boolean {
  return (
    message.role === 'lucid' &&
    (message.state === 'streaming' || message.state === 'interrupted')
  );
}

/** Only locally submitted, started turns can be stopped; waiting prompts stay in the queue. */
export function stoppableTurn(messages: AskMessage[], runningId?: string): AskMessage | undefined {
  const localActive = (message: AskMessage) =>
    isActiveTurn(message) && !message.observed && !!message.requestId;
  return (
    messages.find((message) => message.id === runningId && localActive(message)) ??
    messages.findLast(localActive)
  );
}

/** A pending turn belongs in the queue until the computer starts processing it. */
export function isPendingTurn(message: AskMessage | undefined): boolean {
  return message?.role === 'lucid' && (message.state === 'sending' || message.state === 'queued');
}

/** Keep the durable message list intact; hide each waiting reply and its paired prompt.
 * Filter before windowing so a long queue cannot push the active response out of view.
 * A steered prompt has no reply placeholder after acknowledgement, so it becomes visible. */
export function transcriptMessages(messages: AskMessage[]): AskMessage[] {
  return messages.filter(
    (message, index) =>
      !isPendingTurn(message) && !(message.role === 'user' && isPendingTurn(messages[index + 1]))
  );
}

/** Reconnecting does not turn waiting work into an already-started conversation. */
export function interruptTurn(message: AskMessage, note?: string): AskMessage {
  return {
    ...message,
    state: isPendingTurn(message) ? message.state : 'interrupted',
    note,
  };
}

/** Uncertain side effects require a new instruction after reviewing the workspace. */
export function canResendTurn(message: AskMessage | undefined): boolean {
  return !!message && (message.state === 'incomplete' || message.state === 'error') &&
    !message.resent && message.errorCode !== 'interrupted_unknown';
}
