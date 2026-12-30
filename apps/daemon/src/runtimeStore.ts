import { isOrdinaryCodeTraceRequest } from '@lucidity/shared';
import { CODE_OUTPUT_FRAME_BYTES, CODE_OUTPUT_PAGE_SIZE } from '@lucidity/shared/code-output';
import { daemonCodeTrace } from './codeTurnTrace.js';
// @ts-expect-error Node 22 runtime API; the repository's Node type baseline is 20.
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { dirname } from 'node:path';
import { ChatAttachmentSchema, FileUploadMetadataSchema, HarnessImageSchema, type ChatAttachment, type FileUploadMetadata, type HarnessImage, type HarnessRequest, type RunReview, type SeparateTurnReason } from '@lucidity/shared';
import type { TurnFrame, TurnState } from './turnLog.js';
import { RecallIndex } from './recall/index.js';

const terminalTypes = new Set(['done', 'error', 'cancelled']);
// Older ledgers can contain torn frames. A malformed frame has no session to resume.
const sessionEvent = "CASE WHEN json_valid(frame) THEN json_type(frame, '$.sessionId') = 'text' ELSE 0 END";

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`;
  return JSON.stringify(value);
}

export function conversationKey(request: { kind: string; repoId?: string; workerId?: string; mode?: string }): string {
  return request.kind === 'code'
    ? JSON.stringify(['code', request.repoId, request.workerId ?? request.mode ?? 'worktree'])
    : request.kind;
}

export interface ConversationSearchRow {
  id: string;
  cursor: number;
  prompt: string | null;
  reply: string | null;
  outcome: string | null;
  queueAction: string | null;
}

/** Local execution authority. Transactions commit before their receipts reach the transport. */
export class RuntimeStore {
  readonly recall: RecallIndex;
  private readonly changes = new EventEmitter().setMaxListeners(0);
  /** Persist the role in the admission transaction. Publish only once the receipt is durable. */
  onCodeAdmission?: (request: Extract<HarnessRequest, { kind: 'code' }>) => (() => void) | undefined;
  /** Advance an agent exchange in the same transaction as accepting its follow-up. */
  onAgentMessageAdmission?: (request: Extract<HarnessRequest, { kind: 'code' }>) => void;

  subscribe(id: string, listener: () => void): () => void {
    this.changes.on(id, listener);
    return () => { this.changes.off(id, listener); };
  }
  subscribeTerminal(listener: (id: string) => void): () => void {
    this.changes.on('terminal', listener);
    return () => { this.changes.off('terminal', listener); };
  }
  private db: any;
  private storageError?: Error;
  get writable(): boolean { return !this.storageError; }
  private write<T>(action: () => T): T {
    if (this.storageError) throw new Error(`Runtime storage is unavailable until restart: ${this.storageError.message}`);
    try { return action(); }
    catch (error) {
      const code = (error as { code?: string })?.code ?? '';
      if (code.includes('SQLITE') || code === 'ERR_INVALID_STATE')
        this.storageError = error instanceof Error ? error : new Error(String(error));
      throw error;
    }
  }
  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    chmodSync(path, 0o600);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA synchronous=FULL;
      PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, command TEXT, conversation TEXT,
        state TEXT NOT NULL DEFAULT 'accepted', cursor INTEGER NOT NULL DEFAULT 0,
        terminal TEXT, updated INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS runs_conversation ON runs(conversation, updated);
      -- Rows sharing a conversation sit in admission order here, so newest-first reads need no sort.
      CREATE INDEX IF NOT EXISTS runs_conversation_order ON runs(conversation);
      CREATE TABLE IF NOT EXISTS events (
        run_id TEXT NOT NULL, seq INTEGER NOT NULL, frame TEXT NOT NULL,
        PRIMARY KEY(run_id, seq)
      );
      CREATE INDEX IF NOT EXISTS events_session_lookup ON events(run_id, seq) WHERE ${sessionEvent};
      CREATE TABLE IF NOT EXISTS records (
        bucket TEXT NOT NULL, id TEXT NOT NULL, value TEXT NOT NULL,
        PRIMARY KEY(bucket, id)
      );
    `);
    this.recall = new RecallIndex(this.db);
  }

  transaction<T>(action: () => T): T {
    return this.write(() => {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const result = action();
        this.db.exec('COMMIT');
        return result;
      } catch (error) {
        try { this.db.exec('ROLLBACK'); } catch { /* preserve the original storage failure */ }
        throw error;
      }
    });
  }

  get<T>(bucket: string, id: string): T | undefined {
    const row = this.db.prepare('SELECT value FROM records WHERE bucket=? AND id=?').get(bucket, id);
    return row ? JSON.parse(row.value) as T : undefined;
  }
  set(bucket: string, id: string, value: unknown): void {
    this.write(() => this.db.prepare('INSERT INTO records VALUES (?, ?, ?) ON CONFLICT(bucket,id) DO UPDATE SET value=excluded.value')
      .run(bucket, id, JSON.stringify(value)));
  }
  /** Turns not finished yet: how many are working and how many are waiting. */
  openRuns(): { running: number; queued: number } {
    const rows = this.db.prepare(`SELECT state, COUNT(*) AS count FROM runs
      WHERE command IS NOT NULL AND COALESCE(terminal,'')='' GROUP BY state`).all() as { state: string; count: number }[];
    const count = (match: (state: string) => boolean) =>
      rows.filter((row) => match(row.state)).reduce((total, row) => total + row.count, 0);
    return {
      running: count((state) => state === 'running' || state === 'accepted'),
      queued: count((state) => state === 'queued' || state === 'held'),
    };
  }
  delete(bucket: string, id: string): void {
    this.write(() => this.db.prepare('DELETE FROM records WHERE bucket=? AND id=?').run(bucket, id));
  }
  list<T>(bucket: string): T[] {
    return this.db.prepare('SELECT value FROM records WHERE bucket=? ORDER BY rowid').all(bucket)
      .map((row: { value: string }) => JSON.parse(row.value) as T);
  }

  /** Accepted image bytes outlive the temporary upload cache. A deleted image is simply absent here. */
  images(request: HarnessRequest): HarnessImage[] | undefined {
    const slots = this.imageSlots(request);
    return slots === undefined ? undefined : slots.filter((image): image is HarnessImage => image !== null);
  }
  /** The same images with their positions kept: a deleted upload leaves a null so indexes stay stable. */
  imageSlots(request: HarnessRequest): (HarnessImage | null)[] | undefined {
    const inline = 'images' in request ? request.images : undefined;
    if ((request.kind !== 'code' && request.kind !== 'ask') || !request.uploadedImages?.length) return inline;
    const uploaded = this.get<(HarnessImage | null)[]>('request-images', request.id);
    if (uploaded?.length !== request.uploadedImages.length) throw new Error('The saved image attachments are unavailable.');
    return [...(inline ?? []), ...uploaded];
  }

  fileNames(request: HarnessRequest): string[] {
    if (request.kind !== 'code' && request.kind !== 'ask') return [];
    return [...(request.kind === 'code' ? request.files?.map(file => file.name) ?? [] : []),
      ...(this.get<FileUploadMetadata[]>('request-files', request.id)?.map(file => file.name) ?? [])];
  }

  /** The references a request's devices show, as accepted; deletions rewrite them. */
  attachments(requestId: string): ChatAttachment[] {
    return this.get<ChatAttachment[]>('request-attachments', requestId) ?? [];
  }
  /** Every reference a run, steering entry or agent delivery carries, for rebinding after an interrupted acceptance. */
  attachmentBindings(): Array<{ requestId: string; ids: string[] }> {
    const live = (items: ChatAttachment[] | undefined) => (items ?? []).filter(item => !item.deleted).map(item => item.id);
    const runs: { id: string; value: string }[] = this.db.prepare("SELECT id, value FROM records WHERE bucket='request-attachments'").all();
    const bindings = runs.map(row => ({ requestId: row.id, ids: live(JSON.parse(row.value) as ChatAttachment[]) }));
    const generated: { run_id: string; id: string }[] = this.db.prepare(`SELECT run_id, json_extract(frame, '$.attachment.id') AS id FROM events
      WHERE json_extract(frame, '$.type')='attachment' AND json_extract(frame, '$.attachment.deleted') IS NULL`).all();
    for (const row of generated) if (row.id) bindings.push({ requestId: row.run_id, ids: [row.id] });
    const steering: { id: string; value: string }[] = this.db.prepare("SELECT id, value FROM records WHERE bucket='overview-steering'").all();
    for (const row of steering) {
      const ids = Object.keys(JSON.parse(row.value) as Record<string, string>).flatMap(steerId => live(this.get<ChatAttachment[]>('steering-attachments', steerId)));
      if (ids.length) bindings.push({ requestId: row.id, ids });
    }
    return bindings.filter(binding => binding.ids.length);
  }
  /** Tombstone every reference and drop the retained bytes, keeping other images and their positions. */
  markAttachmentDeleted(attachmentId: string, requestIds: string[]): void {
    const tombstone = (item: ChatAttachment) => item.id === attachmentId ? { ...item, deleted: true as const, preview: undefined } : item;
    this.transaction(() => {
      for (const id of requestIds) {
        const list = this.get<ChatAttachment[]>('request-attachments', id);
        if (list?.some(item => item.id === attachmentId)) {
          const references = list.map(tombstone);
          this.set('request-attachments', id, references);
          // Ask and reconnect replays also consume the original acceptance frame.
          this.db.prepare(`UPDATE events SET frame = json_set(frame, '$.attachments', json(?))
            WHERE run_id=? AND json_extract(frame, '$.type')='accepted'`).run(JSON.stringify(references), id);
        }
        // Vision bytes retained for the request itself, by the position its uploadedImages gave them.
        const request = this.command(id);
        const slot = request && 'uploadedImages' in request ? request.uploadedImages?.indexOf(attachmentId) ?? -1 : -1;
        const stored = slot >= 0 ? this.get<(HarnessImage | null)[]>('request-images', id) : undefined;
        if (stored && stored[slot]) this.set('request-images', id, stored.map((image, index) => index === slot ? null : image));
        for (const steerId of Object.keys(this.get<Record<string, string>>('overview-steering', id) ?? {})) {
          const steering = this.get<ChatAttachment[]>('steering-attachments', steerId);
          if (steering?.some(item => item.id === attachmentId)) this.set('steering-attachments', steerId, steering.map(tombstone));
          // A steering entry's images are inline ones followed by its uploads, in upload order.
          const images = this.get<{ images: (HarnessImage | null)[]; imageOnly?: boolean; uploaded?: string[] }>('steering-images', steerId);
          const at = images?.uploaded?.indexOf(attachmentId) ?? -1;
          if (images && at >= 0) {
            const position = images.images.length - images.uploaded!.length + at;
            if (images.images[position]) this.set('steering-images', steerId, { ...images, images: images.images.map((image, index) => index === position ? null : image) });
          }
        }
        // Agent deliveries live in the logged frames; the tombstone travels with every later replay.
        this.db.prepare(`UPDATE events SET frame = json_set(json_remove(frame, '$.attachment.preview'), '$.attachment.deleted', json('true'))
          WHERE run_id=? AND json_extract(frame, '$.type')='attachment' AND json_extract(frame, '$.attachment.id')=?`).run(id, attachmentId);
      }
    });
    for (const id of requestIds) this.changes.emit(id);
  }

  /** The command, attachment data and first replayable receipt are one durable operation. */
  accept(request: HarnessRequest, queuedEntry?: unknown, uploadedImages?: HarnessImage[], uploadedFiles?: FileUploadMetadata[], attachments?: ChatAttachment[], queuedState?: { queuePosition?: number; separateTurn?: SeparateTurnReason }): { duplicate: boolean; frames: TurnFrame[] } {
    const attempt = daemonCodeTrace.enabled && isOrdinaryCodeTraceRequest(request)
      ? daemonCodeTrace.next(request.id, 'sqlite_accept_start') : undefined;
    let publish: (() => void) | undefined;
    const receipt = this.transaction(() => {
      const payload = canonical(request);
      const old = this.db.prepare('SELECT command, cursor FROM runs WHERE id=?').get(request.id);
      if (old?.command && old.command !== payload)
        throw new Error('This request ID already belongs to different input.');
      if (old) return { duplicate: true, frames: this.read(request.id).frames };
      if (uploadedFiles) {
        const files = FileUploadMetadataSchema.array().max(6).parse(uploadedFiles);
        if ((request.kind !== 'code' && request.kind !== 'ask') || JSON.stringify(files.map(file => file.fileId)) !== JSON.stringify(request.uploadedFiles))
          throw new Error('Finish uploading all files before sending.');
        this.set('request-files', request.id, files);
      }
      if ((request.kind === 'code' || request.kind === 'ask') && request.uploadedImages?.length) {
        const images = HarnessImageSchema.array().max(6).parse(uploadedImages);
        if (images.length !== request.uploadedImages.length) throw new Error('Finish uploading all images before sending.');
        this.set('request-images', request.id, images);
      }
      if (request.kind === 'code' && request.recoveryOf) {
        const review = this.get<RunReview>('run-reviews', request.recoveryOf);
        const source = this.command(request.recoveryOf);
        if (!review || review.reviewId !== request.recoveryReviewId || review.continuationId !== request.id ||
            source?.kind !== 'code' || conversationKey(source) !== conversationKey(request) ||
            this.read(source.id).frames.at(-1)?.code !== 'interrupted_unknown' ||
            review.continuedAt || !request.prompt.trim() || request.prompt.trim().startsWith('/'))
          throw new Error('A current review is required before continuing this interrupted turn.');
        this.set('run-reviews', source.id, { ...review, continuedAt: new Date().toISOString(), instruction: request.prompt });
      }
      const references = attachments?.length ? ChatAttachmentSchema.array().max(12).parse(attachments) : undefined;
      if (references) this.set('request-attachments', request.id, references);
      if (request.kind === 'code' && request.agentMessage) this.onAgentMessageAdmission?.(request);
      if (request.kind === 'code') publish = this.onCodeAdmission?.(request);
      this.db.prepare('INSERT INTO runs (id,command,conversation,updated) VALUES (?,?,?,?)')
        .run(request.id, payload, conversationKey(request), Date.now());
      if (request.kind === 'code' && request.agentMessage?.dispatch?.source.revision !== undefined)
        this.set('pending-agent-completion', request.id, request.id);
      const scope = {
        kind: request.kind,
        ...('repoId' in request ? { repoId: request.repoId } : {}),
        ...('workerId' in request ? { workerId: request.workerId } : {}),
        ...('mode' in request ? { mode: request.mode } : {}),
      };
      const frames = [this.appendInside(request.id, { type: 'accepted', requestId: request.id, scope, ...(references ? { attachments: references } : {}) })];
      if (queuedEntry) {
        this.set('queue', request.id, queuedEntry);
        frames.push(this.appendInside(request.id, { type: 'queue_state', requestId: request.id, state: 'queued',
          ...queuedState }));
      }
      return { duplicate: false, frames };
    });
    if (attempt !== undefined) daemonCodeTrace.emit(request.id, receipt.duplicate ? 'duplicate_receipt' : 'sqlite_committed', undefined, attempt);
    publish?.();
    return receipt;
  }

  /** Reassign only the waiting slots. Queue reconstruction reads records in row order,
   * while history, the next follow-up and session recovery use the corresponding runs.
   * Keep the original command and all attachments keyed by ID for exact retries. */
  reorderQueue(conversation: string, expected: string[],
    moves: { id: string; entry: unknown; event: Record<string, unknown> }[], onCommit: () => void) {
    const frames = this.transaction(() => {
      const slots: { id: string; runSlot: number; queueSlot: number }[] = this.db.prepare(`
        SELECT r.id, r.rowid AS runSlot, q.rowid AS queueSlot FROM runs r
        JOIN records q ON q.bucket='queue' AND q.id=r.id
        WHERE r.conversation=? AND r.terminal IS NULL AND r.state='queued'
        ORDER BY q.rowid`).all(conversation);
      const ids = new Set(moves.map(move => move.id));
      if (slots.length !== expected.length || moves.length !== slots.length || ids.size !== slots.length ||
          slots.some((slot, index) => slot.id !== expected[index] || !ids.has(slot.id)))
        throw new Error('The waiting queue changed. Refresh it before reordering.');

      // SQLite assigns positive rowids. Park the selected rows at negative IDs
      // within this transaction so no permutation can collide with an occupied slot.
      const parkRun = this.db.prepare('UPDATE runs SET rowid=-rowid WHERE id=?');
      const parkEntry = this.db.prepare("UPDATE records SET rowid=-rowid WHERE bucket='queue' AND id=?");
      for (const id of expected) {
        parkRun.run(id);
        parkEntry.run(id);
      }
      const placeRun = this.db.prepare('UPDATE runs SET rowid=? WHERE id=?');
      const placeEntry = this.db.prepare("UPDATE records SET rowid=?,value=? WHERE bucket='queue' AND id=?");
      return moves.map(({ id, entry, event }, index) => {
        const slot = slots[index]!;
        placeRun.run(slot.runSlot, id);
        placeEntry.run(slot.queueSlot, JSON.stringify(entry), id);
        return this.appendInside(id, { ...event, requestId: id });
      });
    });
    onCommit();
    for (const { id } of moves) this.changes.emit(id);
    return frames;
  }

  private appendInside(id: string, event: Record<string, unknown>): TurnFrame {
    this.db.prepare('INSERT OR IGNORE INTO runs (id,updated) VALUES (?,?)').run(id, Date.now());
    const run = this.db.prepare('SELECT cursor, terminal FROM runs WHERE id=?').get(id);
    if (run.terminal) {
      // Reconfirm the committed outcome, never continue a completed attempt.
      this.set('protocol-fault', id, { type: event.type, at: new Date().toISOString() });
      return JSON.parse(run.terminal);
    }
    const frame = { ...event, at: Date.now(), seq: run.cursor + 1 };
    const serialized = JSON.stringify(frame);
    const terminal = terminalTypes.has(String(event.type));
    const state = terminal ? String(event.type) : event.type === 'accepted' ? 'accepted' : event.type === 'queue_state' ? String(event.state) : 'running';
    this.db.prepare('INSERT INTO events VALUES (?,?,?)').run(id, frame.seq, serialized);
    this.db.prepare('UPDATE runs SET cursor=?, terminal=?, state=?, updated=? WHERE id=?')
      .run(frame.seq, terminal ? serialized : null, state, Date.now(), id);
    return frame;
  }
  append(id: string, event: Record<string, unknown>): TurnFrame {
    const frame = this.transaction(() => this.appendInside(id, event));
    this.changes.emit(id); // Notify only after the durable transaction commits.
    if (terminalTypes.has(String(event.type))) this.changes.emit('terminal', id);
    return frame;
  }

  status(id: string): Omit<TurnState, 'frames'> {
    const run = this.db.prepare("SELECT cursor, COALESCE(terminal <> '', 0) AS terminated FROM runs WHERE id=?").get(id);
    return { exists: !!run, maxSeq: run?.cursor ?? 0, terminated: !!run?.terminated };
  }
  terminal(id: string): TurnFrame | undefined {
    const row = this.db.prepare('SELECT terminal FROM runs WHERE id=?').get(id);
    return row?.terminal ? JSON.parse(row.terminal) : undefined;
  }
  /** Bounded, read-only SQLite page. Oversized records are returned as gaps. */
  codeOutputPage(id: string, sinceSeq: number): { seq: number; frame: string | null }[] {
    return this.db.prepare(`SELECT seq, CASE WHEN length(CAST(frame AS BLOB)) <= ? THEN frame END AS frame
      FROM events WHERE run_id=? AND seq>? ORDER BY seq LIMIT ?`)
      .all(CODE_OUTPUT_FRAME_BYTES, id, sinceSeq, CODE_OUTPUT_PAGE_SIZE);
  }

  read(id: string, sinceSeq?: number): TurnState {
    const status = this.status(id);
    if (!status.exists) return { ...status, frames: [] };
    const rows = sinceSeq === undefined
      ? this.db.prepare('SELECT frame FROM events WHERE run_id=? ORDER BY seq').all(id)
      : this.db.prepare('SELECT frame FROM events WHERE run_id=? AND seq>? ORDER BY seq').all(id, sinceSeq);
    const frames = rows.map((row: { frame: string }) => JSON.parse(row.frame) as TurnFrame);
    return { ...status, frames };
  }

  importLog(id: string, state: TurnState): void {
    if (!state.exists || this.status(id).exists) return;
    this.transaction(() => {
      const last = [...state.frames].reverse().find((f) => terminalTypes.has(String(f.type)));
      this.db.prepare('INSERT OR IGNORE INTO runs (id,cursor,terminal,state,updated) VALUES (?,?,?,?,?)')
        .run(id, state.maxSeq, last ? JSON.stringify(last) : null, last ? String(last.type) : 'interrupted_unknown', Date.now());
      for (const frame of state.frames)
        this.db.prepare('INSERT OR IGNORE INTO events VALUES (?,?,?)').run(id, frame.seq, JSON.stringify(frame));
    });
  }

  commands(conversation: string, page?: { before?: string; after?: string; limit: number }): { request: HarnessRequest; state: TurnState }[] {
    const rows: { id: string; command: string }[] = page
      ? this.db.prepare(`SELECT id,command FROM runs WHERE conversation=? AND command IS NOT NULL
          AND rowid < COALESCE((SELECT rowid FROM runs WHERE id=?), 9223372036854775807)
          AND rowid > COALESCE((SELECT rowid FROM runs WHERE id=?), 0)
          ORDER BY rowid DESC LIMIT ?`).all(conversation, page.before ?? '', page.after ?? '', page.limit).reverse()
      : this.db.prepare('SELECT id,command FROM runs WHERE conversation=? AND command IS NOT NULL ORDER BY rowid').all(conversation);
    return rows.map((row) => ({ request: JSON.parse(row.command), state: this.read(row.id) }));
  }
  checkoutBoundary(conversation: string): { revision: string; clearedThrough?: string } | undefined {
    return this.db.prepare(`SELECT json_extract(value, '$.revision') AS revision,
      json_extract(value, '$.clearedThrough') AS clearedThrough FROM records
      WHERE bucket='checkout-conversations' AND id=?`).get(conversation);
  }

  /** Gather bounded positions before extracting message text one turn at a time. */
  conversationSearchIds(conversation: string, clearedThrough: string | undefined, limit: number,
    position: { before?: string } | { newer: true; after?: string } | { around: string }): string[] {
    const clearedSlot = clearedThrough ? this.db.prepare('SELECT rowid AS slot FROM runs WHERE id=? AND conversation=?')
      .get(clearedThrough, conversation)?.slot : undefined;
    if (clearedThrough && clearedSlot === undefined) throw new Error('The saved history boundary is unavailable.');
    const floor = clearedSlot ?? 0;
    const id = 'around' in position ? position.around : 'newer' in position ? position.after : position.before;
    const slot = id ? this.db.prepare('SELECT rowid AS slot FROM runs WHERE id=? AND conversation=? AND rowid>? AND command IS NOT NULL')
      .get(id, conversation, floor)?.slot : undefined;
    if (id && slot === undefined) throw new Error('That position is no longer in this conversation.');
    const scope = 'FROM runs WHERE conversation=? AND rowid>? AND command IS NOT NULL';
    const read = (range: string, bound: number | null): string[] => this.db.prepare(`SELECT id ${scope} ${range} LIMIT ?`)
      .all(conversation, floor, bound, limit).map(({ id }: { id: string }) => id);
    if ('around' in position) return [
      ...read('AND rowid<=? ORDER BY rowid DESC', slot).reverse(),
      ...read('AND rowid>? ORDER BY rowid ASC', slot),
    ];
    if ('newer' in position) return read('AND rowid>? ORDER BY rowid ASC', slot ?? floor);
    return read('AND rowid<COALESCE(?, 9223372036854775807) ORDER BY rowid DESC', slot ?? null);
  }

  /** Find never hydrates command attachments or the event ledger. */
  conversationSearchText(id: string, limit: number): ConversationSearchRow {
    return this.db.prepare(`SELECT id, cursor, substr(CASE
      WHEN json_extract(command, '$.scheduledTaskId') IS NOT NULL THEN 'Scheduled task ' || json_extract(command, '$.scheduledTaskId')
      WHEN json_extract(command, '$.senderKind') = 'agent' THEN COALESCE(json_extract(command, '$.agentMessage.message'), json_extract(command, '$.prompt'))
      ELSE COALESCE(json_extract(command, '$.teamRequest.prompt'), json_extract(command, '$.prompt'))
      END, 1, ?) AS prompt, substr(json_extract(terminal, '$.text'), 1, ?) AS reply,
      json_extract(terminal, '$.type') AS outcome, json_extract(terminal, '$.queueAction') AS queueAction
      FROM runs WHERE id=?`).get(limit + 1, limit + 1, id);
  }

  conversationSearchRecord(bucket: string, id: string, limit: number): string | undefined {
    return this.db.prepare('SELECT substr(value,1,?) AS prefix FROM records WHERE bucket=? AND id=?')
      .get(limit + 1, bucket, id)?.prefix;
  }

  /** Only interrupted or steered turns need their streamed text. Bound both event visits and text. */
  conversationSearchFrames(id: string, cursor: number, frameLimit: number, textLimit: number):
    Iterable<{ seq: number; text: string }> {
    return this.db.prepare(`SELECT seq, substr(json_extract(frame, '$.text'), 1, ?) AS text
      FROM events WHERE run_id=? AND seq<=? AND json_valid(frame) AND json_extract(frame, '$.type')='delta' ORDER BY seq`)
      .iterate(textLimit + 1, id, Math.min(cursor, frameLimit));
  }

  /** Walk runs in admission order backwards. Probe only session-bearing events
   * in each run, including the case where the entire conversation has none. */
  latestSession(conversation: string, after?: string): string | undefined {
    return this.db.prepare(`SELECT json_extract(events.frame, '$.sessionId') AS session
      FROM runs CROSS JOIN events INDEXED BY events_session_lookup ON events.run_id=runs.id
      WHERE runs.conversation=? AND ${sessionEvent}
      AND runs.rowid > COALESCE((SELECT rowid FROM runs WHERE id=?), 0)
      ORDER BY runs.rowid DESC, events.seq DESC LIMIT 1`).get(conversation, after ?? '')?.session;
  }
  /** Current work remains visible even when follow-ups fill a history page.
   * Keep SQLite admission order: device clocks and UUID timestamps can differ. */
  withActiveCommands(conversation: string, page: ReturnType<RuntimeStore['commands']>): ReturnType<RuntimeStore['commands']> {
    const ids = page.map((run) => run.request.id);
    const placeholders = ids.map(() => '?').join(',');
    const rows: { id: string; command: string }[] = this.db.prepare(
      `SELECT id,command FROM runs WHERE conversation=? AND command IS NOT NULL
       AND (terminal IS NULL${ids.length ? ` OR id IN (${placeholders})` : ''}) ORDER BY rowid LIMIT 110`,
    ).all(conversation, ...ids);
    return rows.map((row) => ({ request: JSON.parse(row.command), state: this.read(row.id) }));
  }
  /** Summary refreshes need prompts and final replies, without decoding tool logs or attachments. */
  completedText(conversation: string, after?: string): Array<{ id: string; prompt: string; senderKind: string | null; text: string; outcome: string; queueAction: string | null; completedAt: number }> {
    return this.db.prepare(`SELECT id, json_extract(command, '$.prompt') AS prompt,
      json_extract(command, '$.senderKind') AS senderKind,
      COALESCE(json_extract(terminal, '$.text'), json_extract(terminal, '$.message'), '') AS text,
      json_extract(terminal, '$.type') AS outcome, json_extract(terminal, '$.queueAction') AS queueAction, updated AS completedAt
      FROM runs WHERE conversation=? AND terminal IS NOT NULL AND json_extract(command, '$.kind')='code'
      AND rowid > COALESCE((SELECT rowid FROM runs WHERE id=?), 0) ORDER BY rowid`).all(conversation, after ?? '');
  }
  lastCommand(conversation: string): string | undefined {
    return this.db.prepare('SELECT id FROM runs WHERE conversation=? AND command IS NOT NULL ORDER BY rowid DESC LIMIT 1').get(conversation)?.id;
  }
  command(id: string): HarnessRequest | undefined {
    const row = this.db.prepare('SELECT command FROM runs WHERE id=?').get(id);
    return row?.command ? JSON.parse(row.command) : undefined;
  }
  unfinished(conversation: string): boolean {
    return !!this.db.prepare('SELECT id FROM runs WHERE conversation=? AND terminal IS NULL LIMIT 1').get(conversation);
  }

  hasPendingAgentReview(conversation: string, source: string, revision: string): boolean {
    return !!this.db.prepare(`SELECT 1 FROM runs AS work
      WHERE work.conversation=?
        AND json_extract(work.command, '$.agentMessage.dispatch.source.conversationId')=?
        AND json_extract(work.command, '$.agentMessage.dispatch.source.revision')=?
        AND (
          EXISTS (SELECT 1 FROM records WHERE bucket='pending-agent-completion' AND id=work.id)
          OR EXISTS (SELECT 1 FROM records AS reply
            JOIN runs AS review ON review.id=json_extract(reply.value, '$.continuationId')
            WHERE reply.bucket='agent-completions:' || json_extract(work.command, '$.agentMessage.sourceId')
              AND reply.id=work.id AND review.command IS NOT NULL AND review.terminal IS NULL)
        ) LIMIT 1`).get(conversation, source, revision);
  }

  reconcile(owns: (id: string) => boolean): void {
    for (const row of this.db.prepare('SELECT id FROM runs WHERE terminal IS NULL').all() as { id: string }[]) {
      if (owns(row.id)) continue;
      this.append(row.id, { type: 'error', requestId: row.id, code: 'interrupted_unknown',
        message: 'Lucid restarted before this turn settled. It was not run again. Review its work before continuing.' });
    }
  }
  close(): void { this.changes.removeAllListeners(); this.db.close(); }
}
