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

/** Delivery state stays independent of where the pending prompt is displayed. */
export function isPendingTurn(message: AskMessage | undefined): boolean {
  return message?.role === 'lucid' && (message.state === 'sending' || message.state === 'queued');
}

export function createSendingTurn(id: string, requestId: string, messages: AskMessage[]): AskMessage {
  return {
    id, requestId, role: 'lucid', text: '', state: 'sending',
    submittedWhileIdle: !messages.some((message) => isActiveTurn(message) || isPendingTurn(message)),
  };
}

/** Idle sends keep their place in chat through receipt and startup, unless explicitly held. */
export function isQueuedTurn(message: AskMessage | undefined): boolean {
  return isPendingTurn(message) && (!message?.submittedWhileIdle || !!message.blockedBy);
}

/** Queued attachments are already held by the computer and travel with the selected message. */
export function canSteerQueued(messages: AskMessage[], lucidId: string): boolean {
  const at = messages.findIndex((message) => message.id === lucidId && message.state === 'queued');
  const queued = messages[at];
  const user = at > 0 ? messages[at - 1] : undefined;
  return queued?.agentHandoff?.kind !== 'team-request' && !queued?.blockedBy &&
    user?.role === 'user' && !user.replyTo && (!!user.text.trim() || !!user.images?.length);
}

export function anchorSteering(user: AskMessage, active: AskMessage): AskMessage {
  return { ...user, steering: {
    targetId: active.requestId!, beforeText: active.text, beforeTools: [...(active.tools ?? [])],
  } };
}

/** Remove a queued reply after acknowledgement, anchoring its prompt inside the active turn. */
export function settleQueuedMessage(messages: AskMessage[], replyId: string, action: 'cancel' | 'steer'): AskMessage[] {
  const at = messages.findIndex((message) => message.id === replyId);
  if (at < 0) return messages;
  const user = messages[at - 1]?.role === 'user' ? messages[at - 1] : undefined;
  const active = stoppableTurn(messages);
  return messages.flatMap((message, index) => {
    if (index === at || (action === 'cancel' && message === user)) return [];
    if (action === 'steer' && message === user && active?.requestId) return [anchorSteering(message, active)];
    return [message];
  });
}

/** Keep the durable message list intact; hide each queued follow-up and its paired prompt.
 * Filter before windowing so a long queue cannot push the active response out of view.
 * A steered prompt has no reply placeholder after acknowledgement, so it becomes visible. */
export function transcriptMessages(messages: AskMessage[]): AskMessage[] {
  const visible = messages.filter(
    (message, index) =>
      !isQueuedTurn(message) && !(message.role === 'user' && isQueuedTurn(messages[index + 1]))
  );
  const targets = new Set(visible.filter(m => m.role === 'lucid').map(m => m.requestId));
  const corrections = new Map<string, AskMessage[]>();
  for (const message of visible) {
    if (!message.steering || !targets.has(message.steering.targetId)) continue;
    const list = corrections.get(message.steering.targetId) ?? [];
    list.push(message);
    corrections.set(message.steering.targetId, list);
  }
  return visible.flatMap((message) => {
    if (message.steering && targets.has(message.steering.targetId)) return [];
    const inputs = message.role === 'lucid' && message.requestId ? corrections.get(message.requestId) : undefined;
    if (!inputs?.length) return [message];
    const result: AskMessage[] = [];
    let previousText = '';
    let previousTools = 0;
    for (const input of inputs) {
      const snapshot = input.steering!;
      const offset = snapshot.beforeText.startsWith(previousText) ? previousText.length : 0;
      const text = snapshot.beforeText.slice(offset);
      const tools = snapshot.beforeTools.slice(previousTools).map(tool => ({ ...tool, afterChars: Math.max(0, tool.afterChars - offset) }));
      if (text || tools.length) result.push({
        id: `${message.id}:before:${input.id}`, role: 'lucid', text, tools, state: 'done',
        replySourceId: message.requestId && input.requestId && ['done', 'error', 'cancelled'].includes(message.state ?? '')
          ? `${message.requestId}:before:${input.requestId}` : '',
      });
      result.push(input);
      previousText = snapshot.beforeText;
      previousTools = snapshot.beforeTools.length;
    }
    // Completed coding turns replace their streamed progress with a final answer. Keep that
    // answer below the correction; only trim progress that we already rendered above it.
    const finalAnswer = message.state === 'done';
    const offset = !finalAnswer && message.text.startsWith(previousText) ? previousText.length : 0;
    result.push({ ...message,
      text: message.text.slice(offset),
      log: message.log?.startsWith(previousText) ? message.log.slice(previousText.length) : message.log,
      tools: message.tools?.slice(previousTools).map(tool => ({ ...tool, afterChars: Math.max(0, tool.afterChars - previousText.length) })),
    });
    return result;
  });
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
  return !!message && message.state === 'error' &&
    !message.resent && message.errorCode !== 'interrupted_unknown';
}
