import type { AskMessage } from '@/hooks/useLucidAsk';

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
