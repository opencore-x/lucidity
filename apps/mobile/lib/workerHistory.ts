import { ChatAttachmentSchema, DecisionSetSchema, withAttachment, withDecisions, applyTurnTiming, providerFailureFromFrame } from '@lucidity/shared';
import { CodingProgressSchema, ArtifactSchema, withArtifact } from '@lucidity/shared';
import { compactDiff, type DiffChanges } from './diffChanges';
import type { WorkspaceRun, WorkspaceSnapshot } from '@lucidity/shared';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { PROVIDER_NAMES } from './providerHandoff';
import { workingLogText } from './workingLog';
import { anchorSteering } from './chat-transcript';

/** Rebuild a turn from the same sequenced events used for live delivery. */
export function workerRunMessages(
  run: WorkspaceRun,
  cached: AskMessage[] = [],
): AskMessage[] {
  if (run.linkedCompletion) {
    const text = run.frames.at(-1)?.text;
    return typeof text === 'string' ? [{ id: `${run.requestId}:handoff-completion`, role: 'lucid', requestId: run.requestId,
      linkedAgentReply: true, linkedAgentHandoffId: run.linkedCompletion.handoffId, text, state: 'done' }] : [];
  }
  const at = cached.findIndex(
    (m) => m.role === 'lucid' && m.requestId === run.requestId,
  );
  const previous = cached[at];
  let question = cached.find((m) => m.role === 'user' && m.requestId === run.requestId) ??
    (at > 0 && cached[at - 1]?.role === 'user' ? cached[at - 1] : undefined) ??
    { id: `${run.requestId}:user`, requestId: run.requestId, role: 'user' as const, text: run.prompt };
  if (run.replyTo) question = { ...question, replyTo: run.replyTo };
  if (run.agentHandoff) question = { ...question, requestId: run.requestId, text: run.agentHandoff.message, agentHandoff: run.agentHandoff };
  if (run.attachments) question = { ...question, attachments: run.attachments.reduce(withAttachment, question.attachments ?? []), images: undefined };
  const terminal = run.frames.at(-1);
  if (terminal?.type === 'cancelled' && terminal.queueAction === 'cancel') return [];
  if (terminal?.type === 'cancelled' && terminal.queueAction === 'steer') return [question];
  question = { ...question, replySourceId: run.terminated ? `${run.requestId}:user` : '' };
  let message: AskMessage = {
    id: previous?.id ?? `${run.requestId}:reply`,
    role: 'lucid',
    requestId: run.requestId,
    replySourceId: run.terminated ? `${run.requestId}:reply` : '',
    text: '',
    ...(previous?.attachments ? { attachments: previous.attachments } : {}),
    state: 'queued',
    ...(run.agentHandoff ? { agentHandoff: run.agentHandoff } : {}),
    ...(previous?.submittedWhileIdle !== undefined ? { submittedWhileIdle: previous.submittedWhileIdle } : {}),
  };
  const fallbackSeq = Number(run.frames.findLast(frame => !['done', 'error', 'cancelled'].includes(String(frame.type)))?.seq ?? 0);
  const instructions = [...(run.steering ?? [])].sort((a, b) => (a.afterSeq ?? fallbackSeq) - (b.afterSeq ?? fallbackSeq));
  const corrections: AskMessage[] = [];
  const matched = new Set<string>();
  let nextInstruction = 0;
  const captureSteering = (seq: number) => {
    while (nextInstruction < instructions.length && (instructions[nextInstruction].afterSeq ?? fallbackSeq) < seq) {
      const instruction = instructions[nextInstruction++];
      const local = cached.find(item => item.role === 'user' && item.requestId === instruction.id) ??
        cached.find(item => !item.requestId && !matched.has(item.id) && item.steering?.targetId === run.requestId &&
          item.text === instruction.prompt && item.steering.beforeText === message.text);
      if (local) matched.add(local.id);
      corrections.push(anchorSteering({ ...local, id: local?.id ?? `${instruction.id}:user`, requestId: instruction.id,
        role: 'user', text: instruction.agentHandoff?.message ?? instruction.prompt,
        replySourceId: run.terminated ? `${instruction.id}:user` : '',
        ...(instruction.agentHandoff ? { agentHandoff: instruction.agentHandoff } : {}),
        ...(instruction.attachments ? { attachments: instruction.attachments.reduce(withAttachment, local?.attachments ?? []), attachmentRequestId: run.requestId, images: undefined } : {}),
      }, message));
    }
  };
  for (const frame of run.frames) {
    const seq = typeof frame.seq === 'number' ? frame.seq : 0;
    if (seq <= (message.lastSeq ?? 0)) continue;
    captureSteering(seq);
    message.lastSeq = seq;
    message = applyTurnTiming(message, frame);
    if (frame.type === 'compaction') message.compacting = frame.phase === 'start';
    if (['done', 'error', 'cancelled'].includes(String(frame.type))) message.compacting = false;
    if (frame.type === 'coding_progress') {
      const progress = CodingProgressSchema.safeParse(frame.progress);
      if (progress.success) message.progress = progress.data;
    }
    if (frame.type === 'accepted' && Array.isArray(frame.attachments)) {
      const refs = ChatAttachmentSchema.array().safeParse(frame.attachments);
      if (refs.success) question = { ...question, attachments: refs.data.reduce((all, attachment) => withAttachment(all, attachment), question.attachments ?? []), images: undefined };
    }
    if (frame.type === 'attachment') {
      const parsed = ChatAttachmentSchema.safeParse(frame.attachment);
      if (parsed.success) message.attachments = withAttachment(message.attachments, parsed.data);
    }
    if (frame.type === 'decisions') {
      const parsed = DecisionSetSchema.safeParse(frame.set);
      if (parsed.success) message.decisions = withDecisions(message.decisions, parsed.data);
    }
    if (frame.type === 'artifact') {
      const parsed = ArtifactSchema.safeParse(frame.artifact);
      if (parsed.success) message.artifacts = withArtifact(message.artifacts, parsed.data);
    }
    if (frame.type === 'queue_state') {
      message.state = frame.state === 'running' ? 'streaming' : 'queued';
      message.blockedBy = typeof frame.blockedBy === 'string' ? frame.blockedBy : undefined;
      message.note = typeof frame.message === 'string' ? frame.message : undefined;
    }
    if (frame.type === 'delta' && typeof frame.text === 'string') {
      message.text += frame.text;
      message.state = 'streaming';
    }
    if (
      frame.type === 'tool_call' &&
      frame.phase === 'start' &&
      typeof frame.name === 'string'
    )
      message.tools = [
        ...(message.tools ?? []),
        { name: frame.name, afterChars: message.text.length },
      ];
    if (
      frame.type === 'approval_request' &&
      typeof frame.id === 'string' &&
      typeof frame.toolName === 'string'
    )
      message.approvals = [
        ...(message.approvals ?? []).filter((approval) => approval.id !== frame.id),
        { id: frame.id, requestId: run.requestId, toolName: frame.toolName,
          ...(frame.toolInput && typeof frame.toolInput === 'object' && !Array.isArray(frame.toolInput)
            ? { toolInput: frame.toolInput as Record<string, unknown> } : {}),
          ...(typeof frame.cwd === 'string' ? { cwd: frame.cwd } : {}),
        },
      ];
    if (frame.type === 'approval_resolved')
      message.approvals = message.approvals?.filter((a) => a.id !== frame.id);
    if (frame.type === 'code_result') {
      if (typeof frame.checkpointWarning === 'string') message.checkpointWarning = frame.checkpointWarning;
      if (typeof frame.diff === 'string') Object.assign(message, compactDiff({ diff: frame.diff, changes: message.changes }));
      if (frame.changes && typeof frame.changes === 'object') message.changes = frame.changes as DiffChanges;
      if (typeof frame.branch === 'string') message.branch = frame.branch;
      if (typeof frame.movedFrom === 'string') message.movedFrom = frame.movedFrom;
      if (frame.mode === 'in-place' || frame.mode === 'worktree')
        message.mode = frame.mode;
    }
    if (frame.type === 'done') {
      const text = typeof frame.text === 'string' ? frame.text : message.text;
      message.log = workingLogText(message.text, text);
      message.text = text;
      message.state = 'done';
      message.freshStart = frame.freshStart === true || undefined;
      message.approvals = undefined;
    }
    if (frame.type === 'error' || frame.type === 'cancelled') {
      message.state = frame.type === 'error' ? 'error' : 'cancelled';
      message.errorCode = typeof frame.code === 'string' ? frame.code : undefined;
      message.failure = frame.type === 'error' ? providerFailureFromFrame(frame) : undefined;
      message.note =
        typeof frame.message === 'string' ? frame.message : undefined;
      message.approvals = undefined;
    }
  }
  captureSteering(Infinity);
  if (previous && (previous.lastSeq ?? 0) > (message.lastSeq ?? 0))
    message = previous;
  if (run.agentHandoff) message = { ...message, agentHandoff: run.agentHandoff };
  return [
    ...(run.handoff ? [{ id: `${run.requestId}:handoff`, role: 'notice' as const, text: `Continuing with ${PROVIDER_NAMES[run.handoff.to]}.`, handoff: run.handoff }] : []),
    question,
    message,
    ...corrections,
  ];
}

/** Include the prompt and provider notice when locating a turn's position. */
function turnRequestId(messages: AskMessage[], index: number): string | undefined {
  const message = messages[index];
  if (message?.requestId) return message.requestId;
  if (message?.role === 'user' && messages[index + 1]?.role === 'lucid')
    return messages[index + 1]?.requestId;
  if (message?.role === 'notice' && message.handoff)
    return messages.slice(index + 1).find((next) => next.requestId)?.requestId;
  return undefined;
}

const timedRequestId = (id: string | undefined): id is string =>
  !!id && /^[\da-f]{8}-[\da-f]{4}-7[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(id);

export function workerHistory(
  snapshot: WorkspaceSnapshot,
  cached: AskMessage[],
  computerId?: string,
): AskMessage[] {
  const runs = snapshot.runs ?? [];
  const anchored = new Set(runs.flatMap(run => (run.steering ?? []).map(instruction => instruction.id)));
  const covered = new Set([...runs.map((run) => run.requestId), ...anchored]);
  const legacy: AskMessage[] = (snapshot.legacyMessages ?? []).map(message => ({ ...message, replySourceId: message.id }) as AskMessage);
  const messages = legacy.filter(
    (m, i) =>
      !covered.has(m.requestId ?? '') &&
      !(m.role === 'user' && legacy[i + 1]?.role === 'lucid' && covered.has(legacy[i + 1]?.requestId ?? '')),
  );
  messages.push(...runs.filter(run => !anchored.has(run.requestId)).flatMap((run) => workerRunMessages(run, cached)));
  const known = new Set(messages.map((m) => m.id));
  for (let i = 0; i < cached.length; i++) {
    const m = cached[i]!;
    const nextRequest = m.role === 'notice' && m.handoff ? cached.slice(i + 1).find((next) => next.requestId)?.requestId : undefined;
    if ((nextRequest && covered.has(nextRequest)) ||
      known.has(m.id) ||
      covered.has(m.requestId ?? '') ||
      (m.role === 'user' && cached[i + 1]?.role === 'lucid' && covered.has(cached[i + 1]?.requestId ?? ''))
    )
      continue;
    // Rejected sends have no daemon run. Appending them after all durable runs makes
    // an old offline warning look like a new failure on every history refresh.
    // UUIDv7 request IDs also repair caches already saved in that incorrect order.
    // Keep daemon ordering intact, and keep each prompt/notice with its reply.
    const requestId = turnRequestId(cached, i);
    let before = timedRequestId(requestId) ? messages.findIndex((_, index) => {
      const candidate = turnRequestId(messages, index);
      return timedRequestId(candidate) && candidate.toLowerCase() > requestId.toLowerCase();
    }) : -1;
    if (before < 0 && !timedRequestId(requestId)) {
      // Older message IDs do not encode time. Use their next surviving neighbor.
      const next = cached.slice(i + 1).find((message) => known.has(message.id));
      if (next) before = messages.findIndex((message) => message.id === next.id);
    }
    messages.splice(before < 0 ? messages.length : before, 0, m);
    known.add(m.id);
  }
  return computerId ? messages.map(m => m.attachments ? { ...m, attachmentComputerId: computerId } : m) : messages;
}
