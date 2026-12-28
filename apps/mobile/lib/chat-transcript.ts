import type { AskMessage } from '@/hooks/useLucidAsk';
import { applyTurnTiming, separateTurnBlocksDraft, type TurnTimingFrame } from '@lucidity/shared';

export function transcriptTime(at: unknown): number | undefined {
  return typeof at === 'number' && Number.isSafeInteger(at) && at >= 0 ? at : undefined;
}

export function requestTime(id: string | undefined): number | undefined {
  return id && /^[\da-f]{8}-[\da-f]{4}-7[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(id)
    ? Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16) : undefined;
}

export function applyTranscriptTiming(message: AskMessage, frame: TurnTimingFrame): AskMessage {
  const timed = applyTurnTiming(message, frame);
  const at = frame.type === 'queue_state' && frame.state === 'running' ? transcriptTime(frame.at)
    : message.startedAt === undefined ? timed.startedAt : undefined;
  return at !== undefined && at !== timed.transcriptAt ? { ...timed, transcriptAt: at } : timed;
}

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

/** Idle sends keep their place in chat through receipt and startup, unless the computer is holding them. */
export function isQueuedTurn(message: AskMessage | undefined): boolean {
  return isPendingTurn(message) && (!message?.submittedWhileIdle || !!message.blockedBy || !!message.paused || !!message.waiting);
}

/** What the queue header says, why, and which message can resume it. A paused queue outranks a wait for internet. */
export function queueSummary(queued: AskMessage[]) {
  const paused = queued.find((message) => message.paused);
  const state = paused ? 'paused'
    : queued.some((message) => message.waiting) ? 'waiting for internet'
    : queued.some((message) => message.state === 'sending') ? 'pending' : 'queued';
  return {
    title: `${queued.length} ${state}`,
    reason: queued.find((message) => (message.paused || message.waiting) && !message.blockedBy)?.note,
    resumeId: paused?.id,
  };
}

/** Queued attachments are already held by the computer and travel with the selected message. */
export function canSteerQueued(messages: AskMessage[], lucidId: string): boolean {
  const at = messages.findIndex((message) => message.id === lucidId && message.state === 'queued');
  const queued = messages[at];
  const user = at > 0 ? messages[at - 1] : undefined;
  return !!queued && showQueuedSend(queued) && !queued.blockedBy &&
    user?.role === 'user' && !user.replyTo && (!!user.text.trim() || !!user.images?.length);
}

export function showQueuedSend(message: AskMessage): boolean {
  return !message.separateTurn && !message.outbox && !message.agentHandoff?.continuationOf &&
    message.agentHandoff?.kind !== 'team-request';
}

export function queuedDraftRestricted(messages: AskMessage[], id: string): boolean {
  const index = messages.findIndex(message => message.id === id);
  const message = messages[index];
  if (message?.agentHandoff?.continuationOf || message?.agentHandoff?.kind === 'team-request') return true;
  const reason = message?.separateTurn;
  if (!reason) return false;
  // Mobile edits its own local video draft directly, without asking the daemon for the video.
  if (reason === 'video') return !messages[index - 1]?.images?.some(image => image.video);
  return separateTurnBlocksDraft(reason);
}

export function anchorSteering(user: AskMessage, active: AskMessage): AskMessage {
  return { ...user, steering: {
    targetId: active.requestId!, beforeText: active.text, beforeTools: [...(active.tools ?? [])],
  } };
}

/** Remove a queued reply after acknowledgement, anchoring its prompt inside the active turn. */
export function settleQueuedMessage(messages: AskMessage[], replyId: string, action: 'cancel' | 'steer', receiptAt?: number): AskMessage[] {
  const at = messages.findIndex((message) => message.id === replyId);
  if (at < 0) return messages;
  const queuedRequestId = messages[at]?.requestId;
  const user = messages[at - 1]?.role === 'user' ? messages[at - 1] : undefined;
  const active = stoppableTurn(messages);
  return messages.flatMap((message, index) => {
    if (index === at || (action === 'cancel' && message === user)) return [];
    if (action === 'steer' && message === user && active?.requestId) {
      const at = transcriptTime(receiptAt);
      return [anchorSteering({ ...message,
        ...(at !== undefined ? { transcriptAt: at } : {}),
        ...(message.attachments?.length && queuedRequestId ? { attachmentRequestId: queuedRequestId } : {}),
      }, active)];
    }
    return [message];
  });
}

/** Keep the durable message list intact; hide each queued follow-up and its paired prompt.
 * Filter before windowing so a long queue cannot push the active response out of view.
 * A steered prompt has no reply placeholder after acknowledgement, so it becomes visible. */
export function transcriptMessages(messages: AskMessage[]): AskMessage[] {
  const visible = messages.filter((message, index) => {
    if (isQueuedTurn(message)) return false;
    const next = messages[index + 1];
    return !(message.role === 'user' && !message.steering && isQueuedTurn(next) &&
      (!message.requestId || message.requestId === next?.requestId));
  });
  const targets = new Set(visible.filter(m => m.role === 'lucid').map(m => m.requestId));
  const corrections = new Map<string, AskMessage[]>();
  for (const message of visible) {
    if (!message.steering || !targets.has(message.steering.targetId)) continue;
    const list = corrections.get(message.steering.targetId) ?? [];
    list.push(message);
    corrections.set(message.steering.targetId, list);
  }
  const rows = visible.flatMap((message) => {
    if (message.steering && targets.has(message.steering.targetId)) return [];
    const inputs = message.role === 'lucid' && message.requestId ? corrections.get(message.requestId) : undefined;
    if (!inputs?.length) return [message];
    const result: AskMessage[] = [];
    let previousText = '';
    let previousTools = 0;
    let segmentAt = message.transcriptAt ?? message.startedAt ?? requestTime(message.requestId);
    for (const input of inputs) {
      const snapshot = input.steering!;
      const offset = snapshot.beforeText.startsWith(previousText) ? previousText.length : 0;
      const text = snapshot.beforeText.slice(offset);
      const tools = snapshot.beforeTools.slice(previousTools).map(tool => ({ ...tool, afterChars: Math.max(0, tool.afterChars - offset) }));
      if (text || tools.length) result.push({
        id: `${message.id}:before:${input.id}`, role: 'lucid', text, tools, state: 'done',
        ...(segmentAt !== undefined ? { transcriptAt: segmentAt } : {}),
        replySourceId: message.requestId && input.requestId && ['done', 'error', 'cancelled'].includes(message.state ?? '')
          ? `${message.requestId}:before:${input.requestId}` : '',
      });
      result.push(input);
      const at = input.transcriptAt ?? requestTime(input.requestId);
      if (at !== undefined) segmentAt = Math.max(segmentAt ?? at, at);
      previousText = snapshot.beforeText;
      previousTools = snapshot.beforeTools.length;
    }
    // Completed coding turns replace their streamed progress with a final answer. Keep that
    // answer below the correction; only trim progress that we already rendered above it.
    const finalAnswer = message.state === 'done';
    const offset = !finalAnswer && message.text.startsWith(previousText) ? previousText.length : 0;
    result.push({ ...message,
      ...(segmentAt !== undefined ? { transcriptAt: segmentAt } : {}),
      text: message.text.slice(offset),
      log: message.log?.startsWith(previousText) ? message.log.slice(previousText.length) : message.log,
      tools: message.tools?.slice(previousTools).map(tool => ({ ...tool, afterChars: Math.max(0, tool.afterChars - previousText.length) })),
    });
    return result;
  });
  return insertLinkedReports(rows, visible);
}

function insertLinkedReports(rows: AskMessage[], visible: AskMessage[]): AskMessage[] {
  const reports = rows.flatMap(message => {
    if (!message.linkedAgentReply) return [];
    const at = message.transcriptAt ?? requestTime(message.requestId);
    return at === undefined ? [] : [{ message, at }];
  }).sort((a, b) => a.at - b.at);
  if (!reports.length) return rows;
  // Merge reports into the rendered turn segments. Keep prompt/reply adjacency in the
  // underlying message list for queue controls, recovery, and attachment lookup.
  const moved = new Set(reports.map(report => report.message));
  const turnTimes = new Map(visible.flatMap(message => {
    if (message.role !== 'lucid' || message.linkedAgentReply || !message.requestId) return [];
    const at = message.transcriptAt ?? message.startedAt ?? (message.state === 'sending' ? Infinity : requestTime(message.requestId));
    return at === undefined ? [] : [[message.requestId, at] as const];
  }));
  const result: AskMessage[] = [];
  let nextReport = 0;
  for (const [index, message] of rows.entries()) {
    if (moved.has(message)) continue;
    const next = rows[index + 1];
    const pairedId = message.role === 'user' && !message.steering && next?.role === 'lucid' && !next.linkedAgentReply
      ? next.requestId : message.handoff ? next?.requestId : undefined;
    const requestId = message.requestId ?? pairedId;
    const at = message.transcriptAt ?? (requestId && !message.steering ? turnTimes.get(requestId) : undefined) ?? requestTime(requestId);
    if (at !== undefined) {
      while (nextReport < reports.length && reports[nextReport]!.at < at) result.push(reports[nextReport++]!.message);
    }
    result.push(message);
  }
  return result.concat(reports.slice(nextReport).map(report => report.message));
}

/** Keep the running status visible below a linked report without moving the response body. */
export function activityAfterLinkedReports(rows: AskMessage[]): AskMessage | undefined {
  const active = rows.findLastIndex(isActiveTurn);
  return active >= 0 && rows.slice(active + 1).some(message => message.linkedAgentReply) ? rows[active] : undefined;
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
