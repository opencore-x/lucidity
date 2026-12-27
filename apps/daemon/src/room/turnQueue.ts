import { CodexRpcError, SteeringDeliveryUnknown, type BackgroundRelease } from '@lucidity/runtime';
import { STEER_UNAVAILABLE, type AgentControls } from '../agentControls.js';
import { isOrdinaryCodeTraceRequest, separateTurnBlocksDraft, separateTurnMessage, type SeparateTurnReason } from '@lucidity/shared';
import { daemonCodeTrace } from '../codeTurnTrace.js';
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import { HarnessRequestSchema, parseAgentCommand, type ChatAttachment, type FileUploadMetadata, type HarnessRequest } from '@lucidity/shared';
import type { TurnLogStore } from '../turnLog.js';
import type { CodeOrigin } from '../coding/codeOrigin.js';
import { conversationKey } from '../runtimeStore.js';
import { LaneQueue } from '../queue.js';
import type { WorkAdmission } from '../updates/admission.js';
import { EXPIRED_MESSAGE, OFFLINE_EXPIRY_MS, CONNECTION_LOST, LOST_MESSAGE, WAITING_MESSAGE, retryPlan, type OfflineOptions, type TurnHold, type Waiting } from './offlineHold.js';

type Request = Extract<HarnessRequest, { kind: 'ask' | 'code' }>;
type Code = Extract<Request, { kind: 'code' }>;
type CodeScope = Pick<Extract<Request, { kind: 'code' }>, 'repoId' | 'workerId' | 'mode'>;

export class QueuedSteeringUnavailable extends Error {
  constructor(readonly reason: 'linked-reply' | 'turn-changed', message: string) { super(message); }
}

function linkedReply(request: HarnessRequest | undefined) {
  return request?.kind === 'code' && !!request.agentContinuationOf;
}

function separateTurn(request: Request): SeparateTurnReason | undefined {
  if (request.kind !== 'code') return undefined;
  if (request.scheduledTaskId) return 'scheduled-task';
  if (request.teamRequest) return 'team-request';
  if (request.agentContinuationOf) return 'linked-continuation';
  if (request.replyTo) return 'reply';
  if (request.videos?.length) return 'video';
  if (request.files?.length || request.uploadedFiles?.length) return 'files';
}

const draftRefusal: Record<Exclude<SeparateTurnReason, 'files'>, string> = {
  'scheduled-task': 'Scheduled tasks use the saved assignment. Cancel the run to change it.',
  'team-request': 'Approved teammate requests cannot be edited. Cancel it and ask for a new request.',
  'linked-continuation': 'Linked continuations cannot be edited. Cancel it and send a new message.',
  reply: 'This reply keeps a reference to an earlier message. Cancel it and reply again to edit it.',
  video: 'Edit this message on mobile to keep its video attachment.',
};

// A scheduling lane can serialize more than one conversation.
function sameConversation(a: Request, b: (CodeScope & { kind: 'code' }) | { kind: 'ask' }) {
  return a.kind === 'ask' ? b.kind === 'ask' : b.kind === 'code' &&
    a.repoId === b.repoId && a.workerId === b.workerId && (a.mode ?? 'worktree') === (b.mode ?? 'worktree');
}

// Keep a steering message in its place until the provider acknowledges it.
function waitingSlot(entry: Entry) {
  return entry.state === 'queued' || entry.state === 'held' || entry.state === 'steering';
}
type Entry = {
  request: Request;
  /** Execution continuity after a move. The submitted request stays immutable for retries. */
  link?: Pick<Request, 'afterRequestId' | 'resume'>;
  origin?: string;
  state: 'queued' | 'held' | 'running' | 'steering' | 'done' | 'failed' | 'skipped';
  blockedBy?: string;
  action?: 'cancel' | 'steer';
  resume?: string;
  failure?: { message: string; code?: string };
  waiting?: Waiting;
};
function link(entry: Pick<Entry, 'request' | 'link'>) {
  return entry.link ?? entry.request;
}
/** A conversation's batch: on by itself at two queued messages, or when an agent asks for it, until
 * the queue empties. `override` is the owner's choice for the current batch. `active` means work was
 * deferred and the conversation still owes a full check when the queue empties. */
export type BatchState = { active?: boolean; override?: 'on' | 'off' };
export type BatchMode = 'auto' | 'on' | 'off';
/** Queued messages that start a batch without being asked. */
export const AUTO_BATCH_QUEUED = 2;
/** The turn Lucidity queues when a batch's queue empties, so the agent acts on a signal. */
export const QUEUE_EMPTY_MARKER = 'Queue empty, run full checks and push.';
/** Marks a turn that never ran because the one before it failed. */
const PREVIOUS_FAILED = 'previous_failed';
const ACCOUNT_POLICY = 'account_policy';
export function turnLane(req: Request): string {
  return req.kind === 'ask'
    ? 'room:ask'
    : `room:code:${req.repoId}${req.workerId ? `:${req.workerId}` : ''}`;
}

/** A turn a person sent themselves. Only these are ended early, or taken early. */
function personal(request: Request): request is Code {
  return request.kind === 'code' && request.senderKind === 'human' && !request.scheduledTaskId &&
    !request.agentMessage && !request.agentContinuationOf && !request.teamRequest;
}
export const WAITING_ON_JOB = 'Waiting for a background job. You can keep chatting.';
/** An agent or scheduled turn is not ended early: its final text is what gets reported. */
export const WAITING_ON_JOB_BUSY = 'Waiting for a background job. New messages run after it.';

/** Persist before acknowledgement, resolve continuity on the computer, and never replay
 * an execution whose outcome became uncertain. The socket only observes this queue. */
export class DurableTurnQueue {
  private entries = new Map<string, Entry>();
  /** Ordered subset for scheduling. Completed entries still own their receipts and links. */
  private active = new Set<string>();
  private scheduled = new Set<string>();
  private stopped = false;
  private pumping = false;
  private readonly unsubscribeResume?: () => void;
  /** Waiting messages whose next attempt has been allowed. */
  private released = new Set<string>();
  private checks = new Map<string, { next: number; gap: number; since: number }>();
  private timer?: ReturnType<typeof setTimeout>;
  /** Running turns that only wait on background jobs, and how to end each. A restart ends them anyway. */
  private waits = new Map<string, BackgroundRelease>();
  private readonly handed = new Map<string, () => void>();
  /** What each running turn started with, to compare the next message against. */
  private startedWith = new Map<string, string | undefined>();
  constructor(
    private readonly deps: {
      dir: string;
      logs: TurnLogStore;
      lanes: LaneQueue;
      admission?: WorkAdmission;
      sendRaw: (frame: unknown) => void;
      /** Keep accepted work queued and cancellable while startup prerequisites settle. */
      ready?: (request: Request) => boolean;
      skipStoppedCode?: (request: Code) => boolean;
      codeOrigin?: CodeOrigin;
      execute: (request: Request, hold?: TurnHold, backgroundWait?: (release?: BackgroundRelease) => void) => Promise<void>;
      /** Without this, a turn that cannot reach its provider fails as before. */
      offline?: OfflineOptions;
      steerLinkedReply?: AgentControls['steer'];
      steer?: (targetId: string, prompt: string, images?: Request['images']) => Promise<void>;
      /** The model and related choices this message would run with, as one comparable value. */
      settings?: (request: Code) => string;
    },
  ) {
    this.unsubscribeResume = deps.admission?.onResume(() => this.wake());
    mkdirSync(deps.dir, { recursive: true, mode: 0o700 });
    for (const entry of deps.logs.runtime.list<Entry>('queue'))
      this.remember(entry);
    for (const name of readdirSync(deps.dir)
      .filter((name) => name.endsWith('.json'))
      .sort()) {
      const entry = JSON.parse(
        readFileSync(join(deps.dir, name), 'utf8'),
      ) as Entry;
      if (
        ['done', 'failed', 'skipped'].includes(entry.state) &&
        Date.now() - statSync(join(deps.dir, name)).mtimeMs > 24 * 60 * 60_000
      ) {
        unlinkSync(join(deps.dir, name));
        continue;
      }
      if (this.entries.has(entry.request.id)) continue;
      this.deps.logs.runtime.set('queue', entry.request.id, entry);
      this.remember(entry);
    }
    for (const entry of this.entries.values()) {
      const parsed = HarnessRequestSchema.parse(entry.request);
      if (parsed.kind !== 'ask' && parsed.kind !== 'code')
        throw new Error('Invalid queued turn');
      entry.request = parsed;
      if (entry.state === 'running' || entry.state === 'steering') {
        if (!this.saveTerminalState(entry)) {
          this.fail(
            entry,
            'Lucid restarted during this turn. It was not run again. Review its work before continuing.',
            'interrupted_unknown',
          );
        }
      } else if (entry.state === 'skipped' && !this.terminal(parsed.id)) {
        this.publish(parsed.id, {
          type: 'cancelled',
          queueAction: entry.action,
        });
      } else if (entry.state === 'failed' && !this.terminal(parsed.id)) {
        this.publish(parsed.id, {
          type: 'error',
          ...(entry.failure ?? { message:
            'This queued turn could not finish. Review it before resending.' }),
        });
      }
    }
    for (const entry of this.activeEntries()) {
      const previous = link(entry).afterRequestId;
      if (
        entry.state === 'queued' &&
        previous &&
        !this.entries.has(previous) &&
        !this.terminal(previous)
      )
        this.fail(
          entry,
          'Lucid restarted before the preceding turn finished. Review it before resending this message.',
        );
    }
    for (const entry of this.activeEntries()) {
      if (entry.state === 'queued' || entry.state === 'held') this.confirm(entry.request.id);
    }
  }

  private paused(request: Request): boolean {
    return this.deps.logs.runtime.get<boolean>('queue-pauses', turnLane(request)) === true;
  }
  private remember(entry: Entry): void {
    const { id } = entry.request;
    this.entries.set(id, entry);
    if (waitingSlot(entry) || entry.state === 'running') this.active.add(id);
    else this.active.delete(id);
  }
  private *activeEntries(): IterableIterator<Entry> {
    for (const id of this.active) yield this.entries.get(id)!;
  }
  private save(entry: Entry): void {
    const previous = this.entries.get(entry.request.id);
    this.deps.logs.runtime.set('queue', entry.request.id, entry);
    const followers: string[] = [];
    if (entry.request.kind === 'code' && previous && waitingSlot(previous) && !waitingSlot(entry)) {
      let past = false;
      for (const item of this.activeEntries()) {
        if (item === previous) past = true;
        else if (past && waitingSlot(item) && sameConversation(item.request, entry.request)) followers.push(item.request.id);
      }
    }
    this.remember(entry);
    for (const id of followers) this.confirm(id);
  }
  private publish(id: string, event: Record<string, unknown>): void {
    const frame = this.deps.logs.append(id, { ...event, requestId: id });
    if (
      !this.deps.logs.read(id).frames.some((saved) => saved.seq === frame.seq)
    )
      throw new Error('Could not save the queue receipt on this computer.');
    this.deps.sendRaw(frame);
  }
  private terminal(id: string) {
    return this.deps.logs
      .read(id)
      .frames.slice()
      .reverse()
      .find((frame) =>
        ['done', 'error', 'cancelled'].includes(String(frame.type)),
      );
  }
  private session(id: string): string | undefined {
    const frames = this.deps.logs.read(id).frames;
    const value = frames
      .slice()
      .reverse()
      .find((frame) => typeof frame.sessionId === 'string')?.sessionId;
    return typeof value === 'string' ? value : undefined;
  }
  private saveTerminalState(entry: Entry): boolean {
    const id = entry.request.id;
    const terminal = this.terminal(id);
    if (terminal?.type === 'cancelled' && terminal.queueAction === 'cancel')
      this.save({ ...entry, state: 'skipped', action: 'cancel' });
    else if (terminal?.type === 'done')
      this.save({ ...entry, state: 'done', resume: this.session(id) });
    else return false;
    return true;
  }
  private fail(entry: Entry, message: string, code?: string): void {
    const failure = { message, ...(code ? { code } : {}) };
    this.save({ ...entry, state: 'failed', failure });
    if (!this.deps.logs.read(entry.request.id).terminated)
      this.publish(entry.request.id, { type: 'error', ...failure });
    else if (this.terminal(entry.request.id)?.code === CONNECTION_LOST)
      this.keepFollowers(this.entries.get(entry.request.id)!);
    this.settleBatch(turnLane(entry.request));
    this.wake();
  }
  owns(id: string): boolean {
    return this.active.has(id);
  }
  confirm(id: string): void {
    const entry = this.entries.get(id);
    if (!entry || !this.owns(id)) return;
    const position = entry.request.kind === 'code' && waitingSlot(entry)
      ? this.waitingCode(entry.request).indexOf(entry) : undefined;
    this.publish(id, this.queueState(entry, position));
  }
  private waitingCode(request: Code) {
    return [...this.activeEntries()].filter(item => waitingSlot(item) && sameConversation(item.request, request));
  }
  /** Whether this message was written to follow a turn that then lost its connection. */
  private lostBefore(entry: Pick<Entry, 'request' | 'link'>): string | undefined {
    let id = link(entry).afterRequestId;
    while (id && this.entries.get(id)?.state === 'skipped') id = link(this.entries.get(id)!).afterRequestId;
    return id && this.terminal(id)?.code === CONNECTION_LOST ? id : undefined;
  }
  /** Point a follower at the lost turn's session instead of at the failed turn, so that
   * resuming the queue runs it and nothing depends on that turn's log any more. */
  private afterLoss(entry: Entry, lost: string): Entry {
    const source = this.entries.get(lost);
    return { ...entry, link: { resume: this.session(lost) ?? (source && link(source).resume) } };
  }
  /** Nothing behind a half-finished turn runs until the person has looked. It is the
   * ordinary queue pause, so Resume, edit, reorder and remove all work as usual. */
  private pauseForLoss(lane: string): void {
    if (this.deps.logs.runtime.get<boolean>('queue-pauses', lane)) return;
    this.deps.logs.runtime.set('queue-pauses', lane, true);
    this.deps.logs.runtime.set('queue-lost', lane, true);
  }
  private keepFollowers(lost: Entry): void {
    const lane = turnLane(lost.request);
    const followers = [...this.activeEntries()].filter(entry => entry !== lost && waitingSlot(entry) && turnLane(entry.request) === lane);
    // Only a person's message stops the queue. Agent exchanges and scheduled runs alone do not.
    if (!followers.some(({ request }) => request.kind === 'code' && !request.scheduledTaskId && !request.agentMessage &&
        !request.agentContinuationOf && !request.teamRequest && request.prompt !== QUEUE_EMPTY_MARKER)) return;
    this.pauseForLoss(lane);
    for (const entry of followers)
      if (this.lostBefore(entry) === lost.request.id) this.save(this.afterLoss(entry, lost.request.id));
    this.confirmLane(lane);
  }
  /** Removing the last message that was waiting for a look lifts the pause with it. */
  private endLossPause(lane: string): void {
    if (!this.deps.logs.runtime.get<boolean>('queue-lost', lane)) return;
    if ([...this.activeEntries()].some(entry => turnLane(entry.request) === lane && waitingSlot(entry))) return;
    this.deps.logs.runtime.delete('queue-lost', lane);
    this.deps.logs.runtime.delete('queue-pauses', lane);
  }
  /** Waiting for a connection and not yet allowed another attempt. */
  private holding(entry: Entry): boolean {
    return entry.state === 'queued' && !!entry.waiting && !this.released.has(entry.request.id);
  }
  /** The waiting message at the front of this entry's conversation, when another one is holding it up. */
  private heldAhead(entry: Entry): Entry | undefined {
    if (entry.request.kind !== 'code' || entry.state !== 'queued') return undefined;
    const head = this.waitingCode(entry.request)[0];
    return head && head !== entry && this.holding(head) ? head : undefined;
  }
  /** The running turn in this conversation that only waits on a background job. */
  private jobAhead(entry: Entry): Entry | undefined {
    const id = this.runningBeside(entry.request.id);
    return id && this.waits.has(id) ? this.entries.get(id) : undefined;
  }
  /** Whether `next` can end the waiting turn now, and if not, anything new worth telling the person. */
  private behindJob(running: Entry, next: Entry): { release: boolean; reason?: string } {
    const run = running.request, request = next.request;
    // A paused, held or offline message already says why it waits.
    if (next.state !== 'queued' || this.paused(request) || this.holding(next) || !personal(request) ||
        this.deps.logs.runtime.get<boolean>('queue-lost', turnLane(request))) return { release: false };
    const { afterRequestId, resume } = link(next);
    let previous = afterRequestId;
    while (previous && this.entries.get(previous)?.state === 'skipped') previous = link(this.entries.get(previous)!).afterRequestId;
    const why = !personal(run) ? 'an agent or scheduled turn has to finish first'
      : parseAgentCommand(request.prompt) ? 'commands cannot start while it is running'
      : run.fastMode || request.fastMode ? 'Fast mode turns cannot share it'
      : request.handoff ? 'this message switches providers'
      : (previous ? previous !== run.id : resume !== this.session(run.id)) ? 'this message continues a different session'
      : this.deps.settings?.(request) !== this.startedWith.get(run.id) ? 'the model settings changed'
      : undefined;
    return why ? { release: false, reason: `Runs after the background job, because ${why}.` } : { release: true };
  }
  /** End a waiting turn so the message behind it runs now, in the same provider session. */
  private handOff(): void {
    for (const [id, release] of this.waits) {
      const running = this.entries.get(id);
      if (running?.state !== 'running' || running.request.kind !== 'code') { this.waits.delete(id); continue; }
      const lane = turnLane(running.request);
      const next = [...this.activeEntries()].find(entry => waitingSlot(entry) && turnLane(entry.request) === lane);
      if (!next || !sameConversation(next.request, running.request) || !this.behindJob(running, next).release) continue;
      try {
        // Only end the turn for a message that can start right away.
        const resume = this.session(id);
        if (this.deps.ready?.({ ...next.request, resume }) === false) continue;
        this.checkOrigin(next, resume);
      } catch { continue; }
      const stopJobs = release();
      if (!stopJobs) continue;
      this.waits.delete(id);
      this.handed.set(next.request.id, stopJobs);
    }
  }
  /** The provider says a turn is now only waiting on background jobs, or has resumed work. */
  backgroundWait(id: string, release?: BackgroundRelease): void {
    const entry = this.entries.get(id);
    const waiting = this.waits.has(id);
    if (release) this.waits.set(id, release); else this.waits.delete(id);
    if (waiting === !!release || entry?.state !== 'running' || entry.request.kind !== 'code' || this.terminal(id) ||
        !this.deps.logs.runtime.writable) return;
    this.publish(id, { ...this.queueState(entry), ...(release ? {} : { message: 'Working…' }) });
    for (const item of this.waitingCode(entry.request)) this.confirm(item.request.id);
    this.wake();
  }
  private queueState(entry: Entry, position?: number) {
    const restriction = waitingSlot(entry) ? separateTurn(entry.request) : undefined;
    const holder = this.holding(entry) ? entry : this.heldAhead(entry);
    const job = entry.state === 'queued' ? this.jobAhead(entry) : undefined;
    const behind = job && entry.request.kind === 'code' ? this.behindJob(job, this.waitingCode(entry.request)[0]!).reason : undefined;
    return {
      type: 'queue_state',
      state: entry.state === 'running' ? 'running' : 'queued',
      ...(entry.state === 'running' && linkedReply(entry.request) && !this.deps.steerLinkedReply ? { steeringBlocked: 'linked-reply' as const } : {}),
      ...(position === undefined ? {} : { queuePosition: position }),
      ...(restriction ? { separateTurn: restriction } : {}),
      paused: this.paused(entry.request),
      ...(entry.request.kind === 'code' ? { batch: this.batchView(turnLane(entry.request)) } : {}),
      ...(entry.state === 'running' && this.waits.has(entry.request.id)
        ? { backgroundWait: true, message: personal(entry.request) ? WAITING_ON_JOB : WAITING_ON_JOB_BUSY } : {}),
      ...(behind ? { backgroundWait: true, message: behind } : {}),
      ...(entry.blockedBy ? { blockedBy: entry.blockedBy, message: 'Held for review of the interrupted turn.' } : {}),
      ...(this.holding(entry) ? { waiting: 'connection' as const } : {}),
      // Followers carry the sentence too, so apps that only show the newest message still say why.
      ...(holder ? { message: holder.waiting!.expired ? EXPIRED_MESSAGE : WAITING_MESSAGE } : {}),
      ...(!holder && entry.state === 'queued' && this.deps.logs.runtime.get<boolean>('queue-lost', turnLane(entry.request))
        ? { message: LOST_MESSAGE } : {}),
    };
  }
  private batch(lane: string): BatchState {
    return this.deps.logs.runtime.get<BatchState>('queue-batch', lane) ?? {};
  }
  private waiting(lane: string): number {
    return [...this.activeEntries()].filter(entry => turnLane(entry.request) === lane &&
      ((entry.state === 'queued' && !entry.waiting) || entry.state === 'held')).length;
  }
  private batchOn(lane: string, state = this.batch(lane)): boolean {
    return state.override ? state.override === 'on' : !!state.active;
  }
  private batchView(lane: string): { on: boolean; mode: BatchMode } {
    const state = this.batch(lane);
    return { on: this.batchOn(lane, state), mode: state.override ?? 'auto' };
  }
  /** Save a lane's batch and show every message in it the new state. */
  private saveBatch(lane: string, next: BatchState): void {
    const previous = this.batch(lane);
    const clean: BatchState = { ...(next.active ? { active: true } : {}), ...(next.override ? { override: next.override } : {}) };
    if (JSON.stringify(previous) === JSON.stringify(clean)) return;
    if (clean.active || clean.override) this.deps.logs.runtime.set('queue-batch', lane, clean);
    else this.deps.logs.runtime.delete('queue-batch', lane);
    for (const item of this.activeEntries())
      if (turnLane(item.request) === lane) this.confirm(item.request.id);
  }
  /** Start the batch once enough messages wait, unless the owner switched it off. */
  private noteBatch(lane: string, requested = false): void {
    if (!lane.startsWith('room:code:')) return;
    const state = this.batch(lane);
    if (state.active || state.override === 'off') return;
    if (requested || state.override === 'on' || this.waiting(lane) >= AUTO_BATCH_QUEUED) this.saveBatch(lane, { ...state, active: true });
  }
  /** The queue emptied: the batch and the owner's choice for it end together. */
  private endBatch(lane: string): BatchState | undefined {
    const state = this.batch(lane);
    if (!state.active && !state.override) return undefined;
    if ([...this.activeEntries()].some(entry => turnLane(entry.request) === lane)) return undefined;
    this.deps.logs.runtime.delete('queue-batch', lane);
    return state;
  }
  /** An agent asked for this message to be batched with whatever follows it. */
  requestBatch(id: string): void {
    const entry = this.entries.get(id);
    if (entry && this.owns(id)) this.noteBatch(turnLane(entry.request), true);
  }
  /** Whether batch mode applies to the turn now starting, and how many messages wait behind it. */
  batchFor(id: string): { on: boolean; mode: BatchMode } | undefined {
    const entry = this.entries.get(id);
    if (!entry || entry.request.kind !== 'code') return undefined;
    const lane = turnLane(entry.request);
    this.noteBatch(lane);
    return this.batchView(lane);
  }
  enqueue(request: Request, uploadedImages?: Request['images'], uploadedFiles?: FileUploadMetadata[], attachments?: ChatAttachment[]): void {
    if (!request.stream)
      throw new Error('Queued turns require streaming replies.');
    const existing = this.entries.get(request.id);
    if (existing) {
      if (JSON.stringify(HarnessRequestSchema.parse(existing.request)) !== JSON.stringify(HarnessRequestSchema.parse(request)))
        throw new Error('Request ID already belongs to another message.');
      const frames = this.deps.logs.read(request.id).frames;
      if (daemonCodeTrace.enabled && isOrdinaryCodeTraceRequest(request)) daemonCodeTrace.emit(request.id, 'duplicate_receipt');
      for (const frame of frames) this.deps.sendRaw(frame);
      return;
    }
    if (this.deps.logs.read(request.id).exists) {
      if (!this.deps.logs.runtime.command(request.id)) throw new Error('This request was already submitted.');
      const receipt = this.deps.logs.runtime.accept(request);
      for (const frame of receipt.frames) this.deps.sendRaw(frame);
      return;
    }
    if (this.active.size >= 100)
      throw new Error(
        'The computer queue is full. Wait for some messages to finish.',
      );
    if (request.afterRequestId) {
      const previous = this.entries.get(request.afterRequestId)?.request;
      const receipt = this.deps.logs
        .read(request.afterRequestId)
        .frames.find((frame) => frame.type === 'accepted');
      const scope =
        previous ?? (receipt?.scope as Record<string, unknown> | undefined);
      const same =
        scope &&
        (request.kind === 'ask'
          ? scope.kind === 'ask'
          : scope.kind === 'code' &&
            scope.repoId === request.repoId &&
            scope.workerId === request.workerId &&
            (scope.mode ?? 'worktree') === (request.mode ?? 'worktree'));
      if (!same)
        throw new Error(
          'The preceding turn does not belong to this conversation. Refresh it before sending again.',
        );
    }
    const origin = request.kind === 'code' ? this.deps.codeOrigin?.(request, 'enqueue') : undefined;
    const queued: Entry = { request, state: 'queued', origin };
    // Written while that turn was still running, and delivered after it was lost.
    const lost = request.kind === 'code' ? this.lostBefore(queued) : undefined;
    const entry = lost ? this.afterLoss(queued, lost) : queued;
    const position = request.kind === 'code' ? this.waitingCode(request).length : undefined;
    const accepted = this.deps.logs.runtime.accept(request, entry, uploadedImages, uploadedFiles, attachments, {
      queuePosition: position, separateTurn: separateTurn(request),
    });
    this.remember(entry);
    for (const frame of accepted.frames) this.deps.sendRaw(frame);
    if (lost) this.pauseForLoss(turnLane(request));
    if (this.paused(request) || this.heldAhead(entry) || this.jobAhead(entry)) this.confirm(request.id);
    this.noteBatch(turnLane(request));
    this.wake();
  }

  private checkOrigin(entry: Entry, resume = link(entry).resume) {
    if (entry.request.kind !== 'code') return;
    const origin = this.deps.codeOrigin?.({ ...entry.request, resume }, entry.state === 'running' ? 'running' : undefined);
    if (origin && origin !== entry.origin)
      throw new Error('The queued repository changed or could not be verified. Review the Git origin before resending.');
    return origin;
  }

  /** Skipped queue entries inherit their predecessor, so removing B from A→B→C
   * never starts a new conversation or strands C. Failed executions stop dependants. */
  private predecessor(entry: Entry): { ready: boolean; resume?: string; sourceId?: string; blockedBy?: string } {
    const { afterRequestId: id, resume: initial } = link(entry);
    if (!id) return { ready: true, resume: initial };
    const previous = this.entries.get(id);
    if (previous) {
      if (previous.state === 'skipped') return this.predecessor(previous);
      if (previous.state === 'held') return { ready: false, blockedBy: previous.blockedBy ?? id };
      if (previous.state === 'failed' && this.terminal(id)?.code === 'interrupted_unknown') return { ready: false, blockedBy: id };
      if (previous.state === 'failed') throw this.previousFailure(id);
      if (previous.state !== 'done') return { ready: false };
      if (!previous.resume)
        throw new Error(
          'The previous turn has no session to continue. Start a new conversation.',
        );
      return { ready: true, resume: previous.resume, sourceId: id };
    }
    const terminal = this.terminal(id);
    if (!terminal) return { ready: false };
    if (terminal.code === 'interrupted_unknown') return { ready: false, blockedBy: id };
    if (terminal.type !== 'done') throw this.previousFailure(id);
    const resume = this.session(id);
    if (!resume)
      throw new Error(
        'The previous turn has no session to continue. Start a new conversation.',
      );
    return { ready: true, resume, sourceId: id };
  }
  /** A message queued behind a failed turn says why that turn failed, in the turn's own words. */
  private previousFailure(id: string): Error {
    const terminal = this.terminal(id);
    const saved = this.entries.get(id)?.failure;
    const reason = (typeof terminal?.message === 'string' ? terminal.message : saved?.message)?.trim();
    // A turn that never ran because of this one gets the same explanation, not a nested copy of it.
    if ((terminal?.code ?? saved?.code) === PREVIOUS_FAILED && reason)
      return Object.assign(new Error(reason), { code: PREVIOUS_FAILED });
    const why =
      terminal?.type === 'cancelled' ? 'was stopped.'
      : reason ? `failed: ${reason.replace(/[.!?]*$/, '')}.`
      : 'did not finish.';
    return Object.assign(
      new Error(`The previous message ${why} This message was not sent. Send it again to retry.`),
      { code: PREVIOUS_FAILED },
    );
  }
  wake(): void {
    if (this.stopped || this.pumping || this.deps.admission?.accepting === false || !this.deps.logs.runtime.writable) return;
    this.pumping = true;
    queueMicrotask(() => {
      this.pumping = false;
      if (this.stopped || this.deps.admission?.accepting === false || !this.deps.logs.runtime.writable) return;
      this.handOff();
      const occupied = new Set<string>();
      for (const entry of this.activeEntries()) {
        const { id } = entry.request;
        const lane = turnLane(entry.request);
        if ((entry.state === 'queued' || entry.state === 'held') && entry.request.kind === 'code' &&
            (entry.request.agentMessage || entry.request.agentContinuationOf || entry.request.prompt === QUEUE_EMPTY_MARKER) && this.deps.skipStoppedCode) {
          try {
            if (this.deps.skipStoppedCode(entry.request)) {
              void this.control(id, 'cancel').catch(() => {});
              continue;
            }
          } catch (error) {
            this.fail(entry, (error as Error).message, (error as { code?: string }).code);
            continue;
          }
        }
        if (entry.state === 'held' || this.paused(entry.request)) continue;
        if (occupied.has(lane)) continue;
        // Whatever follows a waiting message keeps its place behind it.
        if (entry.state !== 'queued' || this.scheduled.has(id) || this.holding(entry)) { occupied.add(lane); continue; }
        try {
          const previous = this.predecessor(entry);
          if (!previous.ready) {
            if (previous.blockedBy) {
              this.save({ ...entry, state: 'held', blockedBy: previous.blockedBy });
              this.confirm(id);
            }
            continue;
          }
          if (this.deps.ready?.({ ...entry.request, resume: previous.resume }) === false) {
            occupied.add(lane);
            continue;
          }
        } catch (error) {
          this.fail(entry, String((error as Error).message), (error as { code?: string }).code);
          continue;
        }
        occupied.add(lane);
        this.scheduled.add(id);
        void this.deps.lanes
          .run(turnLane(entry.request), async () => {
            const current = this.entries.get(id)!;
            // A move can replace this reservation while another task occupies the lane.
            if (current !== entry || this.stopped || this.deps.admission?.accepting === false || !this.deps.logs.runtime.writable || current.state !== 'queued') return;
            const execute = async () => {
              if (this.paused(current.request)) return;
              try {
                const previous = this.predecessor(current);
                if (!previous.ready) return;
                if (this.deps.ready?.({ ...current.request, resume: previous.resume }) === false) return;
                try {
                  const origin = this.checkOrigin(current, previous.resume);
                  if (origin && previous.sourceId) {
                    const source = this.entries.get(previous.sourceId);
                    const saved = source ? source.origin : this.deps.logs.runtime.get<string>('code-run-origin', previous.sourceId);
                    if (saved !== origin)
                      throw new Error('Cannot verify the previous turn’s Git origin. Review the draft before resending.');
                  }
                } catch (error) {
                  this.fail(current, (error as Error).message, ACCOUNT_POLICY);
                  return;
                }
                this.save({ ...current, state: 'running' });
                this.released.delete(id);
                if (current.request.kind === 'code') this.startedWith.set(id, this.deps.settings?.(current.request));
                let held = false;
                const hold: TurnHold | undefined = this.deps.offline && (async failure => {
                  held = await this.hold({ ...current, state: 'running' }, failure);
                  return held;
                });
                if (daemonCodeTrace.enabled && isOrdinaryCodeTraceRequest(current.request)) daemonCodeTrace.first(id, 'queue_started');
                this.publish(id, { type: 'queue_state', state: 'running',
                  ...(linkedReply(current.request) && !this.deps.steerLinkedReply ? { steeringBlocked: 'linked-reply' } : {}),
                  ...(current.request.kind === 'code' ? { batch: this.batchView(turnLane(current.request)) } : {}) });
                await this.deps.execute({
                  ...current.request,
                  resume: previous.resume,
                  queue: false,
                  afterRequestId: undefined,
                }, hold, release => this.backgroundWait(id, release));
                if (held) {
                  // Stop can land while the held attempt is still closing down.
                  if (this.terminal(id)?.type === 'cancelled') this.save({ ...this.entries.get(id)!, state: 'skipped', action: 'cancel' });
                  return;
                }
                if (!this.saveTerminalState(current))
                  this.fail(
                    current,
                    'The turn ended before completion. Review it before resending.',
                  );
              } catch (error) {
                if (this.deps.logs.runtime.writable) this.fail(this.entries.get(id)!, String((error as Error).message), (error as { code?: string }).code);
              }
            };
            if (this.deps.admission) await this.deps.admission.run(execute);
            else await execute();
          })
          .finally(() => {
            // Stop can land before the turn taking over reaches the provider.
            const stopJobs = this.startedWith.has(id) ? this.handed.get(id) : undefined;
            if (stopJobs) {
              this.handed.delete(id);
              if (!this.stopped && this.terminal(id)?.type === 'cancelled') stopJobs();
            }
            this.scheduled.delete(id);
            this.waits.delete(id);
            this.startedWith.delete(id);
            this.settleBatch(turnLane(entry.request), id);
            this.wake();
          });
      }
      this.watch();
    });
  }
  /** Save the message as waiting, unless the provider turns out to be reachable
   * and the failure could just as well be an account problem. */
  private async hold(entry: Entry, { provider, certain }: Parameters<TurnHold>[0]): Promise<boolean> {
    const offline = this.deps.offline!;
    const { id } = entry.request;
    if (!certain && await offline.reachable(provider)) return false;
    if (this.stopped || !this.deps.logs.runtime.writable || this.entries.get(id)?.state !== 'running' || this.terminal(id)) return false;
    const waiting = { provider, since: entry.waiting?.since ?? Date.now(), attempts: (entry.waiting?.attempts ?? 0) + 1 };
    this.save({ ...entry, state: 'queued', waiting });
    this.checks.delete(id);
    this.check(entry, waiting);
    this.confirmLane(turnLane(entry.request));
    this.watch();
    return true;
  }
  private confirmLane(lane: string): void {
    for (const item of this.activeEntries()) if (turnLane(item.request) === lane) this.confirm(item.request.id);
  }
  private check(entry: Entry, waiting: Waiting) {
    let check = this.checks.get(entry.request.id);
    if (!check) {
      const now = Date.now(), gap = retryPlan(waiting.attempts).first * (this.deps.offline?.unitMs ?? 1_000);
      this.checks.set(entry.request.id, check = { next: now + gap, gap, since: now });
    }
    return check;
  }
  private watch(): void {
    if (this.stopped || this.timer || !this.deps.offline) return;
    if (![...this.activeEntries()].some(entry => this.holding(entry) && !entry.waiting!.expired)) return;
    this.timer = setTimeout(() => {
      void this.retryWaiting().catch(error => console.error(`[queue] could not retry a waiting message: ${(error as Error).message}`))
        .finally(() => { this.timer = undefined; this.watch(); });
    }, this.deps.offline.unitMs ?? 1_000);
    this.timer.unref?.();
  }
  private async retryWaiting(): Promise<void> {
    const offline = this.deps.offline!, unit = offline.unitMs ?? 1_000;
    const answers = new Map<Waiting['provider'], Promise<boolean>>();
    for (const entry of [...this.activeEntries()]) {
      if (this.stopped || !this.deps.logs.runtime.writable) return;
      if (!this.holding(entry) || entry.waiting!.expired) continue;
      const { id } = entry.request, waiting = entry.waiting!;
      if (Date.now() - waiting.since >= (offline.expiryMs ?? OFFLINE_EXPIRY_MS)) {
        // Paused, not failed: the message and those behind it stay, and Resume sends them.
        this.deps.logs.runtime.set('queue-pauses', turnLane(entry.request), true);
        this.save({ ...entry, waiting: { ...waiting, expired: true } });
        this.confirmLane(turnLane(entry.request));
        continue;
      }
      const check = this.check(entry, waiting);
      if (this.paused(entry.request) || Date.now() < check.next) continue;
      const plan = retryPlan(waiting.attempts);
      let answer = answers.get(waiting.provider);
      if (!answer) answers.set(waiting.provider, answer = offline.reachable(waiting.provider).catch(() => false));
      const reachable = await answer;
      const current = this.entries.get(id);
      if (current !== entry || !this.holding(current)) continue;
      if (!reachable && Date.now() - check.since < plan.anyway * unit) {
        check.gap = Math.min(check.gap * 2, plan.longest * unit);
        check.next = Date.now() + check.gap;
        continue;
      }
      this.checks.delete(id);
      this.released.add(id);
      this.confirm(id);
      this.wake();
    }
  }
  /** Something suggests the network is back, so check now instead of on schedule. */
  nudge(): void {
    for (const check of this.checks.values()) check.next = 0;
  }
  /** Stop, for a waiting message that has no running turn to abort. */
  async cancelWaiting(id: string): Promise<boolean> {
    const entry = this.entries.get(id);
    if (!entry || (!entry.waiting && !this.deps.logs.runtime.get<boolean>('queue-lost', turnLane(entry.request)))) return false;
    return this.cancelUnstarted(id);
  }
  /** Messages still waiting in a Code conversation, in execution order, with its batch state. */
  waitingIn(scope: CodeScope): { requests: { request: Request; state: 'queued' | 'held' }[]; withheldCount?: number; batch: { on: boolean; mode: BatchMode } } {
    const lane = turnLane({ kind: 'code', ...scope } as Request);
    const conversation = { ...scope, kind: 'code' as const };
    const entries = [...this.activeEntries()].filter(({ request }) => sameConversation(request, conversation));
    const running = entries.find(entry => entry.state === 'running');
    const waiting = entries.filter(entry => entry.state === 'queued' || entry.state === 'held');
    const batch = this.batchView(lane);
    // All of these messages now have the same checkout scope. Resolve Git once
    // for the batch and compare every saved binding before returning any text.
    const origin = waiting[0] && this.checkOrigin(waiting[0]);
    if (origin && waiting.some(entry => entry.origin !== origin))
      throw new Error('A queued repository changed. Review its Git origin before reading the queue.');
    // A turn that started without an origin cannot prove it may read a newly
    // protected message. Report the backlog without adopting today's origin.
    if (running && !running.origin && origin)
      return { requests: [], withheldCount: waiting.length, batch };
    if (running?.origin && waiting.length && this.checkOrigin(running) !== origin)
      throw new Error('The running and queued turns have different Git origins.');
    const requests = waiting
      .map(entry => ({ request: entry.request, state: entry.state as 'queued' | 'held' }));
    return { requests, batch };
  }
  /** The turn running in this message's conversation, if any. */
  runningBeside(id: string): string | undefined {
    const current = this.entries.get(id);
    if (!current) return undefined;
    return [...this.activeEntries()].find(entry => entry.request.id !== id &&
      entry.state === 'running' && sameConversation(entry.request, current.request))?.request.id;
  }
  pendingAfter(id: string): number | undefined {
    const current = this.entries.get(id);
    if (!current) return undefined;
    return [...this.activeEntries()].filter(entry => entry.request.id !== id &&
      entry.state === 'queued' && turnLane(entry.request) === turnLane(current.request)).length;
  }
  draft(id: string, includeFiles = false, includeUploadedFiles = false) {
    const entry = this.entries.get(id);
    const rejected = entry?.state === 'failed' && entry.failure?.code === ACCOUNT_POLICY && entry.request.senderKind === 'human';
    if (!entry || (!rejected && entry.state !== 'queued' && entry.state !== 'held'))
      throw new Error('This message has already started or left the queue.');
    const restriction = separateTurn(entry.request);
    if (restriction && separateTurnBlocksDraft(restriction))
      throw new Error(draftRefusal[restriction]);
    if ((!includeFiles && entry.request.kind === 'code' && entry.request.files?.length) ||
        (!includeUploadedFiles && entry.request.uploadedFiles?.length) || entry.request.videos?.length)
      throw new Error('Edit this message on mobile to keep its video or document attachments.');
    return { text: entry.request.kind === 'code' && entry.request.imageOnly ? '' : entry.request.prompt, images: this.deps.logs.runtime.images(entry.request),
      ...(entry.request.uploadedFiles?.length ? { uploadedFiles: entry.request.uploadedFiles } : {}),
      ...(entry.request.kind === 'code' && entry.request.files?.length ? { files: entry.request.files } : {}) };
  }
  /** Cancel a turn that has not started. One already running is left alone. */
  async cancelUnstarted(id: string): Promise<boolean> {
    const entry = this.entries.get(id);
    if (!entry || (entry.state !== 'queued' && entry.state !== 'held')) return false;
    await this.control(id, 'cancel');
    return true;
  }
  /** Compare the complete owner view before changing anything, including scheduled callbacks. */
  reorder(id: string, expected: string[], beforeId?: string): void {
    const target = this.entries.get(id);
    if (this.stopped || target?.request.kind !== 'code' || target.state !== 'queued')
      throw new Error('This Code message has already started or left the queue.');
    const scope = target.request, lane = turnLane(scope);
    const waiting = this.waitingCode(scope);
    if (expected.length < 2 || expected.length !== waiting.length ||
        waiting.some((entry, index) => entry.request.id !== expected[index]))
      throw new Error('The waiting queue changed. Refresh it before reordering.');
    const order = waiting.filter(entry => entry !== target);
    const at = beforeId === undefined ? order.length : order.findIndex(entry => entry.request.id === beforeId);
    if (at < 0 || at === expected.indexOf(id)) throw new Error('Choose a different position in this conversation.');
    order.splice(at, 0, target);

    for (const entry of this.activeEntries()) {
      const req = entry.request;
      if (turnLane(req) !== lane) continue;
      // A linked reply can change slots. Its original handoff and sender stay
      // on the immutable request and are revalidated before execution.
      if (req.kind !== 'code' || !sameConversation(req, scope) || entry.blockedBy ||
          (entry.state !== 'running' && (entry.state !== 'queued' || req.scheduledTaskId || req.agentMessage?.initialSettings ||
            (req.agentContinuationOf && (req.senderKind !== 'agent' || req.agentMessage)) ||
            req.teamRequest || req.recoveryOf || req.handoff || this.deps.logs.runtime.get('queue-markers', req.id))))
        throw new Error('This queue contains work that cannot be reordered.');
      // An unlocked policy can return no live origin even for a bound turn.
      // Verify live policy independently of the saved conversation bindings.
      this.checkOrigin(entry);
      if (entry.origin !== target.origin)
        throw new Error('The queued repository changed. Review the Git origin before reordering.');
    }

    // Follow cancelled links first. A dependency on another waiting slot follows
    // that slot, so A (running) → B → C becomes A → C → B, never a cycle.
    let root: Entry['link'];
    const moves = order.map((item, index) => {
      let source = waiting[index]!;
      while (link(source).afterRequestId) {
        const previous = this.entries.get(link(source).afterRequestId!);
        if (previous?.state !== 'skipped') break;
        if (!sameConversation(previous.request, scope) || previous.origin !== target.origin)
          throw new Error('Review the skipped turn before reordering.');
        source = previous;
      }
      const { afterRequestId, resume } = link(source);
      const dependency = afterRequestId ? expected.indexOf(afterRequestId) : -1;
      if (dependency >= index) throw new Error('Invalid queue dependency.');
      if (dependency < 0) {
        root ??= { afterRequestId, resume };
        if (root.afterRequestId !== afterRequestId || (!afterRequestId && root.resume !== resume))
          throw new Error('Cannot reorder messages that continue different sessions.');
      }
      if (afterRequestId && dependency < 0) {
        const anchor = this.entries.get(afterRequestId);
        const request = anchor?.request ?? this.deps.logs.runtime.command(afterRequestId);
        const origin = anchor ? anchor.origin : this.deps.logs.runtime.get<string>('code-run-origin', afterRequestId);
        if (request?.kind !== 'code' || !sameConversation(request, scope) || origin !== target.origin ||
            (anchor?.state !== 'running' && !this.predecessor(source).ready))
          throw new Error('Review the preceding turn before reordering.');
      }
      const entry = { ...item, link: { afterRequestId: order[dependency]?.request.id ?? afterRequestId, resume: afterRequestId ? undefined : resume } };
      const previous = this.predecessor(entry);
      if (previous.blockedBy) throw new Error('Review the interrupted turn before reordering.');
      if (previous.ready) this.checkOrigin(entry, previous.resume);
      return { id: item.request.id, entry, event: this.queueState(entry, index) };
    });
    const frames = this.deps.logs.runtime.reorderQueue(conversationKey(scope), expected, moves, () => {
      for (const key of expected) this.active.delete(key);
      for (const move of moves) this.remember(move.entry);
    });
    for (const frame of frames) this.deps.sendRaw(frame);
    this.wake();
  }

  async control(
    id: string,
    action: 'cancel' | 'steer' | 'pause' | 'resume' | 'batch-on' | 'batch-off' | 'batch-auto',
    activeId?: string,
    authenticatedHuman = false,
  ): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) throw new Error('This message is not in the computer queue.');
    if (action === 'batch-on' || action === 'batch-off' || action === 'batch-auto') {
      if (entry.request.kind !== 'code' || !this.owns(id)) throw new Error('Batch mode applies to queued coding messages.');
      const lane = turnLane(entry.request);
      const { override: _, ...state } = this.batch(lane);
      this.saveBatch(lane, action === 'batch-auto' ? state : { ...state, override: action === 'batch-on' ? 'on' : 'off' });
      this.noteBatch(lane);
      return;
    }
    if (action === 'pause' || action === 'resume') {
      // The target identifies the lane even if it started while the click was in flight.
      const lane = turnLane(entry.request);
      this.deps.logs.runtime.set('queue-pauses', lane, action === 'pause');
      this.deps.logs.runtime.delete('queue-lost', lane);
      if (action === 'resume') {
        // Resuming is asking for the send, however long it has waited.
        for (const item of this.activeEntries())
          if (turnLane(item.request) === lane && item.waiting?.expired) this.save({ ...item, waiting: undefined });
        this.nudge();
      }
      this.confirmLane(lane);
      this.wake();
      return;
    }
    if (entry.state === 'skipped' && entry.action === action) {
      const frame = this.terminal(id);
      if (frame) this.deps.sendRaw(frame);
      return;
    }
    if (entry.state !== 'queued' && entry.state !== 'held') {
      if (action === 'steer') throw new QueuedSteeringUnavailable('turn-changed', 'This message has already started or left the queue.');
      throw new Error('This message has already started or left the queue.');
    }
    if (action === 'steer') {
      const restriction = separateTurn(entry.request);
      if (restriction) throw new Error(separateTurnMessage(restriction));
      if (entry.state === 'held') throw new Error('Review the interrupted turn before using this follow-up.');
      if (!activeId)
        throw new Error('There is no active turn to influence.');
      const active = this.entries.get(activeId);
      if (
        active
          ? !sameConversation(active.request, entry.request) ||
            active.state !== 'running'
          : entry.request.kind !== 'code' || entry.request.workerId !== activeId
      )
        throw new QueuedSteeringUnavailable('turn-changed',
          'The active turn does not belong to this conversation.',
        );
      // A direct correction already targets a turn. Promoting an independent
      // message must preserve its speed and exact Fast binding. A worker's
      // initial turn can be running outside the queue, with only a receipt.
      const target = active?.request ?? this.deps.logs.runtime.command(activeId);
      const linked = linkedReply(target);
      if (linked && (!this.deps.steerLinkedReply || !authenticatedHuman || !personal(entry.request) ||
           this.deps.logs.runtime.get('queue-markers', id)))
        throw new QueuedSteeringUnavailable('linked-reply', 'An agent reply is running. Your message will stay queued for its own turn.');
      const steer = linked ? this.deps.steerLinkedReply : this.deps.steer;
      if (!steer) throw new Error('There is no active turn to influence.');
      const runningFast = target?.kind === 'code' ? target.fastMode : undefined;
      const queuedFast = entry.request.kind === 'code' ? entry.request.fastMode : undefined;
      if (runningFast?.provider !== queuedFast?.provider || runningFast?.model !== queuedFast?.model)
        throw new Error('This message has a different Fast mode setting or model. Let it run as a separate turn.');
      if (active) this.checkOrigin(active);
      const origin = this.checkOrigin(entry);
      if (origin && active?.origin !== origin)
        throw new Error('Cannot verify the active turn’s Git origin. The message will stay queued.');
      this.save({ ...entry, state: 'steering' });
      try {
        await steer(activeId, entry.request.prompt, this.deps.logs.runtime.images(entry.request));
      } catch (error) {
        if (linked && (error instanceof SteeringDeliveryUnknown ||
            (error instanceof CodexRpcError && error.method === 'turn/steer' && error.failure !== 'rejected'))) {
          // A timeout or disconnect can follow delivery. Keep the row for
          // review instead of replaying the input as an independent turn.
          this.save({ ...entry, state: 'held', blockedBy: activeId });
          this.confirm(id);
          throw new Error('Could not confirm delivery. This message is held for review.');
        }
        // A refused human correction remains a normal queued message even if
        // the automatic predecessor fails at its exchange deadline.
        this.save(linked && link(entry).afterRequestId === activeId ? this.afterLoss(entry, activeId) : entry);
        this.wake();
        if (linked && error instanceof Error && error.message === STEER_UNAVAILABLE)
          throw new QueuedSteeringUnavailable('turn-changed', 'That turn ended. Your message is still queued.');
        throw error;
      }
    }
    this.save({ ...entry, state: 'skipped', action });
    this.publish(id, { type: 'cancelled', queueAction: action });
    this.settleBatch(turnLane(entry.request), link(entry).afterRequestId);
    this.wake();
  }
  /** Called whenever a message leaves the lane. When a batch that deferred work ends after a
   * completed turn, queue the marker that tells the agent to run its full checks and push. */
  private settleBatch(lane: string, after?: string): void {
    if (this.stopped || !this.deps.logs.runtime.writable) return;
    this.endLossPause(lane);
    const ended = this.endBatch(lane);
    while (after && this.entries.get(after)?.state === 'skipped') after = link(this.entries.get(after)!).afterRequestId;
    const last = after ? this.entries.get(after)?.request : undefined;
    if (!ended?.active || last?.kind !== 'code' || this.terminal(after!)?.type !== 'done') return;
    const marker: Request = { id: uuidv7(), kind: 'code', senderKind: 'agent', repoId: last.repoId,
      ...(last.workerId ? { workerId: last.workerId } : {}), mode: last.mode, prompt: QUEUE_EMPTY_MARKER,
      stream: true, queue: true, afterRequestId: last.id };
    try {
      this.deps.logs.runtime.set('queue-markers', marker.id, true);
      this.enqueue(marker);
    } catch (error) {
      console.error(`[queue] could not queue the batch's queue-empty marker: ${(error as Error).message}`);
    }
  }
  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.unsubscribeResume?.();
  }
}
