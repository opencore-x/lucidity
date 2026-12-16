import { ChatAttachmentSchema, withAttachment, applyTurnTiming, PROVIDER_ERROR_KINDS, DecisionSetSchema, withDecisions, providerRetryFromFrame, type DecisionSet, type ProviderRetry } from '@lucidity/shared';
import { sessionProvider, type HarnessImage, type WorkspaceRun, type WorkspaceSnapshot } from '@lucidity/shared';
import type { ToolMark } from '@lucidity/shared/chat-activity';
import type { Approval, Message, Provider, QueuedPrompt, TurnStatus } from './protocol.js';

export interface ConversationRun extends WorkspaceRun {
  files?: import('@lucidity/shared').HarnessFile[];
  uploadedDocuments?: import('./documentTypes.js').UploadedDocument[];
  images?: HarnessImage[];
  steering?: (NonNullable<WorkspaceRun['steering']>[number] & { images?: HarnessImage[] })[];
  submittedWhileIdle?: boolean;
  /** Full attachment bytes retained from a local send, not a metadata-only history read. */
  localDraft?: boolean;
}

/** Insert local delivery and shell entries without reordering provider output.
 * A reply's segments share the original turn timestamp; their sequence, including
 * accepted instructions between segments, is more precise than that timestamp. */
export function insertConversationOverlays(messages: Message[], overlays: Message[]): Message[] {
  const result: Message[] = [];
  const ordered = [...overlays].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  let next = 0;
  for (const message of messages) {
    while (next < ordered.length && (ordered[next].at ?? 0) < (message.at ?? 0)) result.push(ordered[next++]);
    result.push(message);
  }
  return result.concat(ordered.slice(next));
}

/** The status belongs to the running reply, but must sit after any newer transcript entries. */
export function liveTranscriptActivity(messages: readonly Message[]) {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if (message.live) return { message, inline: index === messages.length - 1 };
  }
}

/** Runs are replaced by mergeRun when history or live frames change. Reuse the
 * projection of unchanged histories instead of replaying every background turn
 * on every snapshot. The caller may append local delivery/shell messages. */
export function createConversationProjector(workspaceId: string) {
  let previous: { runs: ConversationRun[]; legacy: WorkspaceSnapshot['legacyMessages']; fallback: Provider;
    view: ReturnType<typeof conversationView> } | undefined;
  return (runs: ConversationRun[], legacy: WorkspaceSnapshot['legacyMessages'], fallback: Provider) => {
    if (!previous || previous.legacy !== legacy || previous.fallback !== fallback ||
      previous.runs.length !== runs.length || runs.some((run, i) => run !== previous!.runs[i])) {
      previous = { runs, legacy, fallback, view: conversationView(workspaceId, runs, legacy, fallback) };
    }
    const view = previous.view;
    return { ...view, messages: [...view.messages], queue: [...view.queue], approvals: [...view.approvals] };
  };
}

export function mergeRun(previous: ConversationRun | undefined, incoming: ConversationRun): ConversationRun {
  const frames = new Map<number, Record<string, unknown>>();
  for (const frame of [...(previous?.frames ?? []), ...incoming.frames]) {
    if (!Number.isSafeInteger(frame.seq) || Number(frame.seq) <= 0) continue;
    const old = frames.get(Number(frame.seq));
    const tombstone = old?.type === 'attachment' ? ChatAttachmentSchema.safeParse(old.attachment) : undefined;
    if (tombstone?.success && tombstone.data.deleted && frame.type === 'attachment') continue;
    frames.set(Number(frame.seq), frame);
  }
  const ordered = [...frames.entries()].sort(([a], [b]) => a - b).map(([, frame]) => frame);
  const instructions = new Map((previous?.steering ?? []).map(item => [item.id, item]));
  for (const item of incoming.steering ?? []) instructions.set(item.id, {
    ...instructions.get(item.id), ...item,
    ...((item.attachments || instructions.get(item.id)?.attachments) ? { attachments: (item.attachments ?? []).reduce(withAttachment, instructions.get(item.id)?.attachments ?? []) } : {}),
    afterSeq: item.afterSeq ?? instructions.get(item.id)?.afterSeq ??
      Number(ordered.slice().reverse().find(frame => !['done', 'error', 'cancelled'].includes(String(frame.type)))?.seq ?? 0),
  });
  const steering = [...instructions.values()];
  const attachments = (incoming.attachments ?? []).reduce(withAttachment, previous?.attachments ?? []);
  return { ...previous, ...incoming, ...(attachments.length ? { attachments } : {}), ...(steering.length ? { steering } : {}), prompt: incoming.prompt || previous?.prompt || '', frames: ordered,
    terminated: ordered.some((frame) => ['done', 'error', 'cancelled'].includes(String(frame.type))) || incoming.terminated };
}

type BatchView = NonNullable<import('./protocol.js').Workspace['batch']>;
/** The computer's batch state for a conversation, read from its queue receipts. */
function batchView(value: unknown): BatchView | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { on, mode } = value as { on?: unknown; mode?: unknown };
  return typeof on === 'boolean' && (mode === 'auto' || mode === 'on' || mode === 'off') ? { on, mode } : undefined;
}

function userContent(run: { attachments?: import('@lucidity/shared').ChatAttachment[]; prompt: string; fileNames?: string[]; imageOnly?: boolean; imageCount?: number; imageNames?: (string | null)[]; images?: HarnessImage[] }, requestId: string, steeringId?: string) {
  if (run.attachments?.length) return { text: run.imageOnly ? '' : run.prompt, attachments: run.attachments, attachmentRequestId: requestId };
  const count = run.imageCount ?? run.images?.length ?? 0;
  return { text: count > 0 && (run.imageOnly || (run.imageOnly === undefined && run.prompt === 'Please look at the attached images.')) ? '' : run.prompt,
    ...(run.fileNames?.length ? { fileNames: run.fileNames } : {}),
    ...(count ? { images: Array.from({ length: count }, (_, index) => ({ requestId, steeringId, index,
      ...((run.imageNames?.[index] ?? run.images?.[index]?.name) ? { name: run.imageNames?.[index] ?? run.images?.[index]?.name } : {}),
      ...(run.images?.[index] ? { dataUrl: `data:${run.images[index].mediaType};base64,${run.images[index].dataBase64}` } : {}) })) } : {}) };
}

function timestamp(id: string): number | undefined {
  return /^[a-f0-9]{8}-[a-f0-9]{4}-7/i.test(id) ? Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16) : undefined;
}

// An agent can reserve a request ID well before sending its message.
function admittedAt(run: ConversationRun): number | undefined {
  const first = run.frames[0];
  if (first?.type === 'accepted' && typeof first.at === 'number' && Number.isSafeInteger(first.at)) return first.at;
  return timestamp(run.requestId);
}

export function compareConversationRuns(a: ConversationRun, b: ConversationRun): number {
  const left = admittedAt(a), right = admittedAt(b);
  if (left !== undefined && right !== undefined && left !== right) return left - right;
  return a.requestId.localeCompare(b.requestId);
}

function lineChanges(value: unknown): Message['changes'] {
  if (!value || typeof value !== 'object') return undefined;
  const { added, removed } = value as Record<string, unknown>;
  if (typeof added !== 'number' || !Number.isSafeInteger(added) || added < 0 ||
      typeof removed !== 'number' || !Number.isSafeInteger(removed) || removed < 0) return undefined;
  return { added, removed };
}

/** Render durable history and live events identically. The daemon owns the
 * conversation; this projection contains no executor or executable queue. */
export function conversationView(workspaceId: string, runs: ConversationRun[], legacy: WorkspaceSnapshot['legacyMessages'] = [], fallback: Provider = 'claude') {
  const messages: Message[] = legacy.map((message) => ({ id: message.id,
    role: message.role === 'lucid' ? 'assistant' : message.role, text: message.text, canReply: message.role !== 'notice' && !!message.text.trim(),
    changes: message.role === 'lucid' ? lineChanges(message.changes) : undefined,
    provider: message.provider === 'claude' || message.provider === 'codex' ? message.provider : undefined,
    at: typeof message.at === 'number' ? message.at : undefined }));
  const queue: QueuedPrompt[] = [], approvals: Approval[] = [];
  const linkedCompletions: Message[] = [];
  let status: TurnStatus = 'idle', error: string | undefined, activity: string | undefined;
  let providerTurnFailed = false;
  let completedTurnId: string | undefined, hasWaitingTurn = false;
  let resume: string | undefined, activeId: string | undefined, reviewRequestId: string | undefined, queuePaused = false, queueManuallyPaused = false, queueBlocked = false;
  let batch: BatchView | undefined;
  const anchored = new Set(runs.flatMap(run => (run.steering ?? []).map(item => item.id)));
  const runsById = new Map(runs.map(run => [run.requestId, run]));
  for (const run of [...runs].sort(compareConversationRuns)) {
    const at = admittedAt(run);
    if (run.linkedCompletion) {
      const text = run.frames.at(-1)?.text;
      if (typeof text === 'string') {
        // The daemon puts the worker title and outcome in the first paragraph.
        const split = text.indexOf('\n\n');
        const agentReport = split > 0 && text.slice(0, split).includes(' · ')
          ? { label: text.slice(0, split), body: text.slice(split + 2) }
          : { label: 'Agent report', body: text };
        linkedCompletions.push({ id: `${run.requestId}:handoff-completion`, role: 'assistant', text, at, agentReport });
      }
      continue;
    }
    let text = '', state: 'queued' | 'running' | 'done' | 'failed' | 'cancelled' = 'queued';
    let failure: string | undefined, progress: string | undefined, blocked = false, paused = false, runBatch: BatchView | undefined;
    let failureInfo: Message['failure'];
    let providerError = false;
    let timing: import('@lucidity/shared').TurnTiming = {};
    let compacting = false;
    let retry: ProviderRetry | undefined;
    let changes: Message['changes'];
    let queueAction: unknown, freshStart = false, interrupted = false;
    const pending = new Map<string, Approval>();
    let tools: ToolMark[] = [];
    let attachments: import('@lucidity/shared').ChatAttachment[] = [];
    let decisions: DecisionSet[] = [];
    let userAttachments = run.attachments;
    const segments: Message[] = [];
    const fallbackSeq = Number(run.frames.slice().reverse().find(frame => !['done', 'error', 'cancelled'].includes(String(frame.type)))?.seq ?? 0);
    const instructions = [...(run.steering ?? [])].sort((a, b) => (a.afterSeq ?? fallbackSeq) - (b.afterSeq ?? fallbackSeq));
    let nextInstruction = 0;
    let provider = run.handoff?.to ?? fallback;
    const splitBefore = (seq: number) => {
      while (nextInstruction < instructions.length && (instructions[nextInstruction].afterSeq ?? fallbackSeq) < seq) {
        const instruction = instructions[nextInstruction++];
        const agentHandoff = instruction.agentHandoff ?? runsById.get(instruction.id)?.agentHandoff;
        if (text || tools.length || attachments.length || decisions.length) segments.push({ id: `${run.requestId}:before:${instruction.id}`, role: 'assistant',
          text, tools, ...(attachments.length ? { attachments, attachmentRequestId: run.requestId } : {}), ...(decisions.length ? { decisions } : {}), provider, at, live: false, canReply: run.terminated && !!text.trim() });
        segments.push({ id: `${instruction.id}:user`, role: 'user', canReply: run.terminated,
          ...userContent(instruction, run.requestId, instruction.id),
          ...(agentHandoff ? { text: agentHandoff.message, agentHandoff, steered: true } : {}), at: timestamp(instruction.id) });
        text = ''; tools = []; attachments = []; decisions = [];
      }
    };
    for (const frame of run.frames) {
      splitBefore(Number(frame.seq));
      if (typeof frame.sessionId === 'string') {
        resume = frame.sessionId;
        provider = sessionProvider(resume) ?? provider;
      }
      timing = applyTurnTiming(timing, frame);
      // The provider is retrying until something else happens. Bookkeeping frames don't end it.
      if (frame.type === 'retry') retry = providerRetryFromFrame(frame);
      else if (!['queue_state', 'coding_progress', 'accepted', 'session'].includes(String(frame.type))) retry = undefined;
      if (frame.type === 'accepted') {
        const refs = ChatAttachmentSchema.array().safeParse(frame.attachments);
        if (refs.success) userAttachments = refs.data.reduce((all, attachment) => withAttachment(all, attachment), userAttachments ?? []);
      }
      if (frame.type === 'attachment') {
        const ref = ChatAttachmentSchema.safeParse(frame.attachment);
        if (ref.success) attachments = withAttachment(attachments, ref.data);
      }
      if (frame.type === 'decisions') {
        const set = DecisionSetSchema.safeParse(frame.set);
        if (set.success) decisions = withDecisions(decisions, set.data);
      }
      if (frame.type === 'code_result') changes = lineChanges(frame.changes);
      if (frame.type === 'compaction') compacting = frame.phase === 'start';
      if (frame.type === 'queue_state') {
        state = frame.state === 'running' ? 'running' : 'queued';
        blocked = typeof frame.blockedBy === 'string';
        paused = frame.paused === true;
        runBatch = batchView(frame.batch) ?? runBatch;
        if (typeof frame.message === 'string') progress = frame.message;
      }
      if (frame.type === 'delta' && typeof frame.text === 'string') { text += frame.text; state = 'running'; }
      if (frame.type === 'coding_progress' && frame.progress && typeof frame.progress === 'object' &&
        typeof (frame.progress as { detail?: unknown }).detail === 'string') progress = (frame.progress as { detail: string }).detail;
      if (frame.type === 'tool_call' && typeof frame.name === 'string') { progress = frame.name; state = 'running'; }
      if (frame.type === 'tool_call' && frame.phase === 'start' && typeof frame.name === 'string')
        tools.push({ name: frame.name, afterChars: text.length });
      if (frame.type === 'approval_request' && typeof frame.id === 'string' && typeof frame.toolName === 'string') {
        pending.set(frame.id, { id: frame.id, workspaceId, toolName: frame.toolName,
          input: JSON.stringify(frame.toolInput ?? {}, null, 2) });
        state = 'running';
      }
      if (frame.type === 'approval_resolved' && typeof frame.id === 'string') pending.delete(frame.id);
      if (frame.type === 'done') { text = typeof frame.text === 'string' ? frame.text : text; state = 'done'; freshStart = frame.freshStart === true; pending.clear(); }
      if (frame.type === 'error') {
        state = 'failed'; failure = typeof frame.message === 'string' ? frame.message : 'This turn could not finish.';
        const kind = PROVIDER_ERROR_KINDS.find(value => value === frame.kind);
        const detail = typeof frame.detail === 'string' && frame.detail.trim() ? frame.detail : undefined;
        failureInfo = kind || detail ? { ...(kind ? { kind } : {}), ...(detail ? { detail } : {}) } : undefined;
        providerError = !!failureInfo || frame.provider === 'claude' || frame.provider === 'codex';
        if (frame.provider === 'claude' || frame.provider === 'codex') provider = frame.provider;
        if (frame.code === 'interrupted_unknown') {
          interrupted = true;
          failure = 'This run was interrupted. Some changes may already be complete.'; failureInfo = undefined;
          if (!run.reviewedContinuationId) reviewRequestId = run.requestId;
        }
        pending.clear();
      }
      if (frame.type === 'cancelled') { state = 'cancelled'; queueAction = frame.queueAction; pending.clear(); }
    }
    splitBefore(Infinity);
    if (run.terminated && (state === 'queued' || state === 'running')) {
      state = 'failed'; failure = 'This turn ended without a saved result. Review its work before continuing.';
    }
    if (queueAction === 'cancel' || (queueAction === 'steer' && anchored.has(run.requestId))) continue;
    if (run.handoff) messages.push({ id: `${run.requestId}:handoff`, role: 'notice', text: `Continuing with ${run.handoff.to === 'claude' ? 'Claude' : 'Codex'}.`, at });
    const waiting = state === 'queued' && !run.terminated;
    hasWaitingTurn ||= waiting;
    if (waiting) activity = progress ?? 'Waiting for computer…';
    if (waiting && (!run.submittedWhileIdle || blocked || paused)) {
      if (run.prompt) queue.push({ id: run.requestId, at, replyTo: run.replyTo, text: run.agentHandoff?.message ?? userContent(run, run.requestId).text, agentHandoff: run.agentHandoff, fileNames: run.fileNames, ...((run.imageCount ?? run.images?.length) ? { imageCount: run.imageCount ?? run.images?.length } : {}) });
      queuePaused ||= blocked || paused;
      queueManuallyPaused ||= paused;
      queueBlocked ||= blocked;
    } else {
      if (run.prompt) messages.push({ id: `${run.requestId}:user`, role: 'user', canReply: run.terminated, replyTo: run.replyTo, ...userContent({ ...run, attachments: userAttachments }, run.requestId), ...(run.agentHandoff ? { text: run.agentHandoff.message, agentHandoff: run.agentHandoff } : {}), at });
      messages.push(...segments);
      const nothingProduced = !text && !attachments.length && !decisions.length && !tools.length && !changes;
      if (!waiting && queueAction !== 'steer' && !(state === 'failed' && failure && nothingProduced)) messages.push({ id: `${run.requestId}:reply`, role: 'assistant', text, ...(attachments.length ? { attachments, attachmentRequestId: run.requestId } : {}), ...(decisions.length ? { decisions } : {}), provider, at, ...timing, canReply: run.terminated && !!text.trim(),
        compacting: !run.terminated && state === 'running' && compacting,
        ...(retry && !run.terminated && state === 'running' ? { retrying: retry } : {}),
        live: !run.terminated && state === 'running', stopped: state === 'cancelled', tools, changes });
      if (failure) messages.push({ id: `${run.requestId}:error`, role: 'notice', text: failure, at, ...(failureInfo ? { failure: failureInfo, provider } : {}) });
      if (freshStart) messages.push({ id: `${run.requestId}:fresh`, role: 'notice', text: 'The provider started a new conversation without its previous session memory.', at });
    }
    if (!run.terminated && state !== 'failed' && state !== 'cancelled' && state !== 'done') {
      if (runBatch) batch = runBatch;
      if (state === 'running') { activeId = run.requestId; activity = progress; status = pending.size ? 'needs-approval' : 'running'; }
      approvals.push(...pending.values());
    } else if (!activeId) {
      status = interrupted || state === 'cancelled' ? 'interrupted' : state === 'failed' ? 'failed' : 'idle';
      completedTurnId = state === 'done' ? run.requestId : undefined;
      error = interrupted ? undefined : failure;
      providerTurnFailed = providerError;
    }
  }
  if (queue.length && !activeId && !queuePaused) status = 'running';
  return { messages: linkedCompletions.length ? insertConversationOverlays(messages, linkedCompletions) : messages,
    queue, approvals, status, error, activity, resume, activeId, reviewRequestId, queuePaused, queueManuallyPaused, queueBlocked,
    completedTurnId: status === 'idle' && !hasWaitingTurn ? completedTurnId : undefined,
    ...(batch ? { batch } : {}),
    providerTurnFailed: status === 'failed' && providerTurnFailed };
}
