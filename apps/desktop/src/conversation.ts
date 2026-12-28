import { ChatAttachmentSchema, withAttachment, applyTurnTiming, PROVIDER_ERROR_KINDS, DecisionSetSchema, withDecisions, providerRetryFromFrame, SeparateTurnReasonSchema, type SeparateTurnReason, type ChatAttachment, type DecisionSet, type ProviderRetry } from '@lucidity/shared';
import { isContinuationNotice, sessionProvider, type HarnessImage, type WorkspaceRun, type WorkspaceSnapshot } from '@lucidity/shared';
import type { ToolMark } from '@lucidity/shared/chat-activity';
import { sortWaitingQueue } from './queueOrder.js';
import type { Approval, Message, Provider, QueuedPrompt, TurnStatus } from './protocol.js';

export interface ConversationRun extends WorkspaceRun {
  files?: import('@lucidity/shared').HarnessFile[];
  uploadedDocuments?: import('./documentTypes.js').UploadedDocument[];
  images?: HarnessImage[];
  steering?: (NonNullable<WorkspaceRun['steering']>[number] & { images?: HarnessImage[]; fromQueue?: true })[];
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

/** Remember daemon admission order across overlapping head and older pages. */
export function mergeHistoryOrder(known: readonly string[], page: readonly string[], before?: string): readonly string[] {
  const positions = new Map(page.map((id, index) => [id, index]));
  const merged: string[] = [];
  let next = 0;
  for (const id of known) {
    const index = positions.get(id);
    if (index !== undefined) {
      if (index >= next) merged.push(...page.slice(next, index + 1));
      next = Math.max(next, index + 1);
    } else {
      if (id === before) {
        merged.push(...page.slice(next));
        next = page.length;
      }
      merged.push(id);
    }
  }
  merged.push(...page.slice(next));
  return merged.length === known.length && merged.every((id, index) => id === known[index]) ? known : merged;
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
    historyOrder?: readonly string[]; view: ReturnType<typeof conversationView> } | undefined;
  return (runs: ConversationRun[], legacy: WorkspaceSnapshot['legacyMessages'], fallback: Provider, historyOrder?: readonly string[]) => {
    if (!previous || previous.legacy !== legacy || previous.fallback !== fallback || previous.historyOrder !== historyOrder ||
      previous.runs.length !== runs.length || runs.some((run, i) => run !== previous!.runs[i])) {
      previous = { runs, legacy, fallback, historyOrder, view: conversationView(workspaceId, runs, legacy, fallback, historyOrder) };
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
    frames.set(Number(frame.seq), old && frame.at === undefined && typeof old.at === 'number' ? { ...frame, at: old.at } : frame);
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

function userContent(run: { attachments?: ChatAttachment[]; prompt: string; fileNames?: string[]; imageOnly?: boolean; imageCount?: number; imageNames?: (string | null)[]; images?: HarnessImage[] },
  requestId: string, steeringId?: string, attachmentRequestId = requestId) {
  if (run.attachments?.length) return { text: run.imageOnly ? '' : run.prompt, attachments: run.attachments, attachmentRequestId };
  const count = run.imageCount ?? run.images?.length ?? 0;
  return { text: count > 0 && (run.imageOnly || (run.imageOnly === undefined && run.prompt === 'Please look at the attached images.')) ? '' : run.prompt,
    ...(run.fileNames?.length ? { fileNames: run.fileNames } : {}),
    ...(count ? { images: Array.from({ length: count }, (_, index) => ({ requestId, steeringId, index,
      ...((run.imageNames?.[index] ?? run.images?.[index]?.name) ? { name: run.imageNames?.[index] ?? run.images?.[index]?.name } : {}),
      ...(run.images?.[index] ? { dataUrl: `data:${run.images[index].mediaType};base64,${run.images[index].dataBase64}` } : {}) })) } : {}) };
}

function acceptedAttachments(current: ChatAttachment[] | undefined, value: unknown) {
  const refs = ChatAttachmentSchema.array().safeParse(value);
  return refs.success ? refs.data.reduce(withAttachment, current ?? []) : current;
}

function timestamp(id: string): number | undefined {
  return /^[a-f0-9]{8}-[a-f0-9]{4}-7/i.test(id) ? Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16) : undefined;
}

// An agent can reserve a request ID well before sending its message.
function receiptTime(run: ConversationRun): number | undefined {
  const accepted = run.frames.find(frame => frame.type === 'accepted');
  return typeof accepted?.at === 'number' && Number.isSafeInteger(accepted.at) ? accepted.at : undefined;
}

function admittedAt(run: ConversationRun): number | undefined {
  return receiptTime(run) ?? timestamp(run.requestId);
}

function queuedSteeringReceipt(run: ConversationRun | undefined) {
  return run?.frames.find(frame => frame.type === 'cancelled' && frame.queueAction === 'steer');
}

export function compareConversationRuns(a: ConversationRun, b: ConversationRun): number {
  return (admittedAt(a) ?? 0) - (admittedAt(b) ?? 0) || a.requestId.localeCompare(b.requestId);
}

function lineChanges(value: unknown): Message['changes'] {
  if (!value || typeof value !== 'object') return undefined;
  const { added, removed } = value as Record<string, unknown>;
  if (typeof added !== 'number' || !Number.isSafeInteger(added) || added < 0 ||
      typeof removed !== 'number' || !Number.isSafeInteger(removed) || removed < 0) return undefined;
  return { added, removed };
}

function isGeneratedNotice(run: ConversationRun) {
  return isContinuationNotice(run.agentHandoff) && run.agentHandoff?.message === run.prompt && !run.replyTo && !run.localDraft &&
    !run.images?.length && !run.imageCount && !run.attachments?.length && !run.fileNames?.length && !run.files?.length && !run.uploadedDocuments?.length;
}

/** Render durable history and live events identically. The daemon owns the
 * conversation; this projection contains no executor or executable queue. */
export function conversationView(workspaceId: string, runs: ConversationRun[], legacy: WorkspaceSnapshot['legacyMessages'] = [], fallback: Provider = 'claude',
  historyOrder: readonly string[] = []) {
  const messages: Message[] = legacy.map((message) => ({ id: message.id,
    role: message.role === 'lucid' ? 'assistant' : message.role, text: message.text, canReply: message.role !== 'notice' && !!message.text.trim(),
    changes: message.role === 'lucid' ? lineChanges(message.changes) : undefined,
    provider: message.provider === 'claude' || message.provider === 'codex' ? message.provider : undefined,
    at: typeof message.at === 'number' ? message.at : undefined }));
  const queue: QueuedPrompt[] = [], approvals: Approval[] = [];
  const linkedCompletions: Message[] = [];
  const linkedReports = new Map<string, Message>();
  const hiddenMessageIds = new Set<string>();
  const transcript: { id: string; at?: number; pending: boolean; messages: Message[] }[] = [];
  const ranks = new Map(historyOrder.map((id, index) => [id, index]));
  const comparePosition = (a: string, b: string) => (ranks.get(a) ?? Infinity) - (ranks.get(b) ?? Infinity) || a.localeCompare(b);
  let status: TurnStatus = 'idle', error: string | undefined, activity: string | undefined;
  // What the computer says about a message waiting for a connection outlasts the queue behind it.
  let waitingForInternet: string | undefined;
  let providerTurnFailed = false;
  let completedTurnId: string | undefined, hasWaitingTurn = false;
  let resume: string | undefined, activeId: string | undefined, reviewRequestId: string | undefined, queuePaused = false, queueManuallyPaused = false, queueBlocked = false;
  let batch: BatchView | undefined;
  const anchored = new Set(runs.flatMap(run => (run.steering ?? []).map(item => item.id)));
  const runsById = new Map(runs.map(run => [run.requestId, run]));
  for (const run of [...runs].sort((a, b) => (admittedAt(a) ?? 0) - (admittedAt(b) ?? 0) || comparePosition(a.requestId, b.requestId))) {
    const at = admittedAt(run);
    if (run.linkedCompletion) {
      const text = run.frames.at(-1)?.text;
      if (typeof text === 'string') {
        // The daemon puts the worker title and outcome in the first paragraph.
        const split = text.indexOf('\n\n');
        const agentReport = split > 0 && text.slice(0, split).includes(' · ')
          ? { label: text.slice(0, split), body: text.slice(split + 2) }
          : { label: 'Agent report', body: text };
        const message: Message = { id: `${run.requestId}:handoff-completion`, role: 'assistant', text, at, agentReport };
        linkedCompletions.push(message);
        const { handoffId } = run.linkedCompletion;
        const previous = linkedReports.get(handoffId);
        if (previous?.text === text && previous.id !== message.id) hiddenMessageIds.add(message.id);
        else if (!previous && run.terminated && run.frames.at(-1)?.type === 'done') linkedReports.set(handoffId, message);
      }
      continue;
    }
    // The parent owns the transcript entry as soon as its steering appears.
    // A stale queue page may still show the original turn waiting for work.
    if (anchored.has(run.requestId)) continue;
    let text = '', state: 'queued' | 'running' | 'done' | 'failed' | 'cancelled' = 'queued';
    let failure: string | undefined, progress: string | undefined, blocked = false, paused = false, runBatch: BatchView | undefined;
    let offline: string | undefined, jobWait: string | undefined;
    let failureInfo: Message['failure'];
    let providerError = false;
    let timing: import('@lucidity/shared').TurnTiming = {};
    let firstStartedAt: number | undefined;
    let compacting = false;
    let retry: ProviderRetry | undefined;
    let changes: Message['changes'];
    let queuePosition: number | undefined;
    let separateTurn: SeparateTurnReason | undefined;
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
        const source = runsById.get(instruction.id);
        const agentHandoff = instruction.agentHandoff ?? source?.agentHandoff;
        const queueReceipt = queuedSteeringReceipt(source);
        const queued = source && (queueReceipt || instruction.fromQueue) ? source : undefined;
        const queuedAt = queueReceipt?.at;
        // The computer binds queued files to the queued request. Direct steering
        // binds its attachments to the active turn, including after history replay.
        const queuedRefs = queued && acceptedAttachments(queued.attachments, queued.frames.find(frame => frame.type === 'accepted')?.attachments);
        const refs = queued ? (instruction.attachments ?? []).reduce(withAttachment, queuedRefs ?? []) : instruction.attachments;
        if (text || tools.length || attachments.length || decisions.length) segments.push({ id: `${run.requestId}:before:${instruction.id}`, role: 'assistant',
          text, tools, ...(attachments.length ? { attachments, attachmentRequestId: run.requestId } : {}), ...(decisions.length ? { decisions } : {}), provider, at, live: false, canReply: run.terminated && !!text.trim() });
        segments.push({ id: `${instruction.id}:user`, role: 'user', canReply: run.terminated,
          ...userContent({ ...instruction, attachments: refs }, run.requestId, instruction.id, queued?.requestId),
          ...(agentHandoff ? { text: agentHandoff.message, agentHandoff, steered: true } : {}),
          at: typeof queuedAt === 'number' && Number.isSafeInteger(queuedAt) ? queuedAt : timestamp(instruction.id) });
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
      firstStartedAt ??= timing.startedAt;
      // The provider is retrying until something else happens. Bookkeeping frames don't end it.
      if (frame.type === 'retry') retry = providerRetryFromFrame(frame);
      else if (!['queue_state', 'coding_progress', 'accepted', 'session'].includes(String(frame.type))) retry = undefined;
      if (frame.type === 'accepted') userAttachments = acceptedAttachments(userAttachments, frame.attachments);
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
        separateTurn = SeparateTurnReasonSchema.safeParse(frame.separateTurn).data;
        queuePosition = frame.state === 'queued' && typeof frame.queuePosition === 'number' &&
          Number.isSafeInteger(frame.queuePosition) && frame.queuePosition >= 0 ? frame.queuePosition : undefined;
        blocked = typeof frame.blockedBy === 'string';
        paused = frame.paused === true;
        offline = frame.waiting === 'connection' && typeof frame.message === 'string' ? frame.message : undefined;
        runBatch = batchView(frame.batch) ?? runBatch;
        if (typeof frame.message === 'string') progress = frame.message;
        jobWait = frame.backgroundWait === true && typeof frame.message === 'string' ? frame.message : undefined;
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
    if (queueAction === 'cancel') continue;
    const waiting = state === 'queued' && !run.terminated;
    hasWaitingTurn ||= waiting;
    if (waiting) activity = progress ?? 'Waiting for computer…';
    if (waiting && offline) waitingForInternet ??= offline;
    // A turn waiting in the queue wasn't visible in the transcript at admission.
    const steeredAt = queueAction === 'steer' ? queuedSteeringReceipt(run)?.at : undefined;
    const turnAt = typeof steeredAt === 'number' && Number.isSafeInteger(steeredAt) ? steeredAt : firstStartedAt ?? at;
    const turnMessages: Message[] = [];
    if (run.handoff) turnMessages.push({ id: `${run.requestId}:handoff`, role: 'notice', text: `Continuing with ${run.handoff.to === 'claude' ? 'Claude' : 'Codex'}.`, at: turnAt });
    // A message the computer is holding belongs with the queue, where it can be edited or removed.
    if (waiting && (!run.submittedWhileIdle || blocked || paused || offline)) {
      if (run.prompt) queue.push({ id: run.requestId, at, replyTo: run.replyTo, ...(offline ? { waitingForInternet: true } : {}),
        ...(queuePosition === undefined ? {} : { queuePosition }),
        ...(separateTurn ? { separateTurn } : {}),
        ...(jobWait ? { note: jobWait } : {}),
        text: run.agentHandoff?.message ?? userContent(run, run.requestId).text, agentHandoff: run.agentHandoff, fileNames: run.fileNames, ...((run.imageCount ?? run.images?.length) ? { imageCount: run.imageCount ?? run.images?.length } : {}) });
      queuePaused ||= blocked || paused;
      queueManuallyPaused ||= paused;
      queueBlocked ||= blocked;
    } else {
      if (run.prompt) turnMessages.push({ id: `${run.requestId}:user`, role: 'user', canReply: run.terminated, replyTo: run.replyTo, ...userContent({ ...run, attachments: userAttachments }, run.requestId), ...(run.agentHandoff ? { text: run.agentHandoff.message, agentHandoff: run.agentHandoff } : {}), at: turnAt });
      let segmentAt = turnAt;
      for (const segment of segments) {
        if (segment.role === 'user' && segment.at !== undefined && (segmentAt === undefined || segment.at > segmentAt)) segmentAt = segment.at;
        turnMessages.push({ ...segment, at: segmentAt });
      }
      const nothingProduced = !text && !attachments.length && !decisions.length && !tools.length && !changes;
      if (!waiting && queueAction !== 'steer' && !(state === 'failed' && failure && nothingProduced)) turnMessages.push({ id: `${run.requestId}:reply`, role: 'assistant', text, ...(attachments.length ? { attachments, attachmentRequestId: run.requestId } : {}), ...(decisions.length ? { decisions } : {}), provider, at: segmentAt, ...timing, canReply: run.terminated && !!text.trim(),
        compacting: !run.terminated && state === 'running' && compacting,
        ...(retry && !run.terminated && state === 'running' ? { retrying: retry } : {}),
        ...(jobWait && !run.terminated && state === 'running' ? { waitingOnJob: jobWait } : {}),
        live: !run.terminated && state === 'running', stopped: state === 'cancelled', tools, changes });
      if (failure) turnMessages.push({ id: `${run.requestId}:error`, role: 'notice', text: failure, at: segmentAt, ...(failureInfo ? { failure: failureInfo, provider } : {}) });
      if (freshStart) turnMessages.push({ id: `${run.requestId}:fresh`, role: 'notice', text: 'The provider started a new conversation without its previous session memory.', at: segmentAt });
    }
    if (turnMessages.length) transcript.push({ id: run.requestId, at: turnAt, pending: !!run.localDraft && !run.frames.length, messages: turnMessages });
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
  sortWaitingQueue(queue);
  if (queue.length && !activeId && !queuePaused && !waitingForInternet) status = 'running';
  if (waitingForInternet && !activeId) activity = waitingForInternet;
  const pendingMessages: Message[] = [];
  for (const turn of transcript.sort((a, b) => (a.at ?? 0) - (b.at ?? 0) || comparePosition(a.id, b.id))) {
    if (isGeneratedNotice(runsById.get(turn.id)!)) hiddenMessageIds.add(`${turn.id}:user`);
    (turn.pending ? pendingMessages : messages).push(...turn.messages);
  }
  const ordered = linkedCompletions.length ? insertConversationOverlays(messages, linkedCompletions) : messages;
  return { messages: ordered.concat(pendingMessages), hiddenMessageIds,
    queue, approvals, status, error, activity, resume, activeId, reviewRequestId, queuePaused, queueManuallyPaused, queueBlocked,
    completedTurnId: status === 'idle' && !hasWaitingTurn ? completedTurnId : undefined,
    ...(batch ? { batch } : {}),
    providerTurnFailed: status === 'failed' && providerTurnFailed };
}
