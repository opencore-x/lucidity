import { z } from 'zod';
import {
  CreateJournalSegmentSchema,
  JournalDaySchema,
  JournalSegmentSchema,
  JournalObservationSchema,
  CorrectJournalSegmentSchema,
} from './schemas/journal.js';
import {
  ProposalWithEvidenceSchema,
  ProposalSchema,
  TaskProposalPayloadSchema,
  LinkProposalPayloadSchema,
} from './schemas/proposal.js';
import { LocalSearchIndex, type IndexedDocument } from './vault-search.js';

/** Reserved application records. Portable exports belong outside this directory. */
export const JOURNAL_RECORDS = 'Journal/Records/';
export function isJournalRecordPath(path: string) {
  const parts: string[] = [];
  for (const part of path.replaceAll('\\', '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  const normalized = parts.join('/').toLowerCase();
  return (
    normalized === 'journal/records' ||
    normalized.startsWith('journal/records/')
  );
}
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const common = { version: z.literal(1), owner: z.uuidv7(), id: z.uuidv7() };
const recordSchema = z.discriminatedUnion('kind', [
  z.object({
    ...common,
    kind: z.literal('capture'),
    segment: JournalSegmentSchema.omit({
      transcript: true,
      correctedTranscript: true,
    }),
    day: JournalDaySchema,
    bodyHash: sha,
  }),
  z.object({
    ...common,
    kind: z.literal('correction'),
    segmentId: z.uuidv7(),
    parents: z.array(sha).min(1),
    at: z.coerce.date(),
    revert: z.boolean(),
    bodyHash: sha,
  }),
  z.object({
    ...common,
    kind: z.literal('deletion'),
    segmentId: z.uuidv7(),
    at: z.coerce.date(),
  }),
  z.object({
    ...common,
    kind: z.literal('extraction'),
    segmentId: z.uuidv7(),
    revision: sha,
    extractorVersion: z.string(),
    at: z.coerce.date(),
    model: z.string().optional(),
    error: z.string().optional(),
    observations: z.array(JournalObservationSchema),
    proposals: z.array(ProposalWithEvidenceSchema),
    legacyStamp: z.unknown().optional(),
  }),
  z.object({
    ...common,
    kind: z.literal('decision'),
    proposalId: z.uuidv7(),
    segmentId: z.uuidv7().nullable(),
    status: z.enum(['accepting', 'accepted', 'rejected']),
    at: z.coerce.date(),
    payload: z.unknown(),
    resultId: z.uuidv7().nullable(),
    reason: z.string().nullable(),
  }),
  z.object({
    ...common,
    kind: z.literal('legacy-proposal'),
    proposal: ProposalWithEvidenceSchema,
    segmentId: z.uuidv7().nullable(),
  }),
  z.object({ ...common, kind: z.literal('legacy-day'), day: JournalDaySchema }),
  z.object({
    ...common,
    kind: z.literal('activation'),
    sourceDigest: sha,
    vaultDigest: sha,
    files: z
      .array(
        z.object({
          path: z.string(),
          hash: sha,
          segmentId: z.uuidv7().optional(),
        }),
      )
      .default([]),
  }),
]);
export type JournalVaultRecord = z.infer<typeof recordSchema>;
type StoredRecord = {
  record: JournalVaultRecord;
  body: string;
  revision: string;
  path: string;
};
export type PrivateJournalSegment = z.infer<typeof JournalSegmentSchema> & {
  observations: z.infer<typeof JournalObservationSchema>[];
  revisions: string[];
  conflicts: { revision: string; text: string }[];
  localDate: string;
  timeZone: string | null;
};
export interface JournalFiles {
  scope(): Promise<string>;
  list(): Promise<
    {
      path: string;
      fingerprint: string;
      downloaded?: boolean;
      uploaded?: boolean;
      conflicted?: boolean;
    }[]
  >;
  read(path: string): Promise<string>;
  /** Atomic create; must never overwrite an existing file. */
  create(path: string, content: string): Promise<void>;
  /** Remove only if the current contents equal expectedContent. */
  remove(path: string, expectedContent: string): Promise<void>;
  requestDownloads?(paths: string[]): Promise<void>;
  hash(content: string): Promise<string>;
  uuid(): string;
}
export class JournalVaultError extends Error {
  constructor(
    public code: 'unavailable' | 'changed' | 'conflict' | 'invalid' | 'deleted',
    message: string,
  ) {
    super(message);
  }
}
const invalid = () =>
  new JournalVaultError(
    'invalid',
    'A Journal record needs attention. Its original file has been preserved.',
  );
const prefix = '<!-- lucidity-journal-v1 ';

/** Immutable files plus a disposable index; no HTTP client or hosted fallback. */
export class JournalVault {
  private records = new Map<
    string,
    StoredRecord & { fingerprint: string; content: string }
  >();
  private scope = '';
  private revoked = false;
  private unresolved = 0;
  private serial: Promise<unknown> = Promise.resolve();
  private listeners = new Set<() => void>();
  private state = { version: 0, pending: 0, ready: false, error: '' };
  constructor(
    readonly owner: string,
    private files: JournalFiles,
    private index?: () => Promise<LocalSearchIndex>,
  ) {
    z.uuidv7().parse(owner);
  }
  get root() {
    return `${JOURNAL_RECORDS}${this.owner}/`;
  }
  get storageScope() {
    return this.scope;
  }
  getSnapshot = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private publish(next: Partial<typeof this.state>) {
    this.state = { ...this.state, ...next, version: this.state.version + 1 };
    this.listeners.forEach((fn) => fn());
  }
  private run<T>(fn: () => Promise<T>): Promise<T> {
    const work = this.serial.then(fn, fn);
    this.serial = work.catch(() => {});
    return work;
  }
  private async session() {
    if (this.revoked)
      throw new JournalVaultError(
        'changed',
        'Reopen Journal to connect the current vault account.',
      );
    let scope: string;
    try {
      scope = await this.files.scope();
    } catch (error) {
      this.records.clear();
      if (error instanceof JournalVaultError && error.code === 'changed')
        this.revoked = true;
      if (this.scope)
        await (
          await this.index?.()
        )?.clear(`${this.scope}:journal:${this.owner}`);
      this.publish({
        ready: false,
        error:
          'Your Journal vault is unavailable. Reconnect the original account.',
      });
      throw error;
    }
    if (!scope)
      throw new JournalVaultError(
        'unavailable',
        'Connect your personal vault to use Journal.',
      );
    if (this.scope && this.scope !== scope) {
      const previous = this.scope;
      this.records.clear();
      this.revoked = true;
      await (await this.index?.())?.clear(`${previous}:journal:${this.owner}`);
      this.publish({
        ready: false,
        error:
          'The vault account changed. Reopen Journal to connect this account.',
      });
      throw new JournalVaultError('changed', this.state.error);
    }
    this.scope = scope;
    return scope;
  }
  private async check(scope: string) {
    if (scope !== (await this.session())) {
      this.records.clear();
      this.revoked = true;
      this.publish({ ready: false });
      throw new JournalVaultError(
        'changed',
        'The vault account changed. Your capture has not been saved to the new account.',
      );
    }
  }
  private async encode(record: JournalVaultRecord, body = '') {
    const metadata = JSON.stringify(recordSchema.parse(record))
      .replaceAll('<', '\\u003c')
      .replaceAll('>', '\\u003e');
    return `${prefix}${metadata} -->\n\n${body}`;
  }
  private async decode(path: string, content: string): Promise<StoredRecord> {
    const end = content.indexOf(' -->\n\n');
    if (!content.startsWith(prefix) || end < 0) throw invalid();
    let record: JournalVaultRecord;
    try {
      record = recordSchema.parse(
        JSON.parse(content.slice(prefix.length, end)),
      );
    } catch {
      throw invalid();
    }
    const body = content.slice(end + ' -->\n\n'.length);
    if (record.owner !== this.owner) throw invalid();
    if (
      'bodyHash' in record &&
      (await this.files.hash(body)) !== record.bodyHash
    )
      throw invalid();
    if (
      record.kind === 'capture' &&
      (record.segment.userId !== this.owner ||
        record.day.userId !== this.owner ||
        record.segment.dayId !== record.day.id ||
        record.segment.id !== record.id)
    )
      throw invalid();
    if (path !== this.path(record)) throw invalid();
    return { path, record, body, revision: await this.files.hash(content) };
  }
  private path(record: JournalVaultRecord) {
    switch (record.kind) {
      case 'capture':
        return `${this.root}captures/${record.day.localDate.replaceAll('-', '/')}/${record.id}.md`;
      case 'correction':
        return `${this.root}corrections/${record.segmentId}/${record.id}.md`;
      case 'deletion':
        return `${this.root}deletions/${record.segmentId}.md`;
      case 'extraction':
        return `${this.root}extractions/${record.segmentId}/${record.id}.md`;
      case 'decision':
        return `${this.root}decisions/${record.proposalId}/${record.id}.md`;
      case 'legacy-proposal':
        return `${this.root}imports/proposals/${record.id}.md`;
      case 'legacy-day':
        return `${this.root}imports/days/${record.id}.md`;
      case 'activation':
        return `${this.root}activation/${record.id}.md`;
    }
  }
  private async commit(record: JournalVaultRecord, body = '') {
    const scope = await this.session();
    const path = this.path(record),
      content = await this.encode(record, body);
    await this.check(scope);
    try {
      await this.files.create(path, content);
    } catch (error) {
      // A response may be lost after a successful create. Only identical bytes are a retry.
      let existing: string;
      try {
        existing = await this.files.read(path);
      } catch {
        throw error;
      }
      if (existing !== content)
        throw new JournalVaultError(
          'conflict',
          'A different Journal record already exists. Both copies have been preserved.',
        );
    }
    await this.check(scope);
    if ((await this.files.read(path)) !== content) throw invalid();
    this.records.set(path, {
      ...(await this.decode(path, content)),
      content,
      fingerprint: '',
    });
    return path;
  }
  refresh = () => this.run(() => this.reconcile());
  private async reconcile() {
    const scope = await this.session();
    try {
      const files = (await this.files.list()).filter((file) =>
        file.path.startsWith(this.root),
      );
      await this.check(scope);
      const paths = new Set(files.map((file) => file.path));
      for (const path of this.records.keys())
        if (!paths.has(path)) this.records.delete(path);
      let pending = 0;
      for (const file of files) {
        if (file.conflicted) {
          this.records.delete(file.path);
          throw new JournalVaultError(
            'conflict',
            'iCloud has conflicting Journal files. Both copies are preserved; resolve them before continuing.',
          );
        }
        if (file.downloaded === false) {
          this.records.delete(file.path);
          pending++;
          continue;
        }
        if (this.records.get(file.path)?.fingerprint === file.fingerprint)
          continue;
        this.records.delete(file.path);
        let content: string;
        try {
          content = await this.files.read(file.path);
        } catch (error) {
          if (
            error instanceof JournalVaultError &&
            error.code === 'unavailable'
          ) {
            pending++;
            continue;
          }
          throw error;
        }
        const decoded = await this.decode(file.path, content);
        await this.check(scope);
        this.records.set(file.path, {
          ...decoded,
          content,
          fingerprint: file.fingerprint,
        });
      }
      if (pending)
        await this.files.requestDownloads?.(
          files
            .filter((f) => f.downloaded === false)
            .slice(0, 8)
            .map((f) => f.path),
        );
      await this.cleanup();
      await this.reindex();
      await this.check(scope);
      this.publish({
        pending: pending + this.unresolved,
        ready: true,
        error: '',
      });
    } catch (error) {
      // Never let an invalid/deleted record leave searchable stale words behind.
      await (await this.index?.())?.clear(`${scope}:journal:${this.owner}`);
      this.publish({
        ready: false,
        error:
          error instanceof JournalVaultError
            ? error.message
            : 'Journal could not read your vault. Your files are unchanged.',
      });
      throw error;
    }
  }
  private tombstones() {
    return new Set(
      [...this.records.values()].flatMap(({ record }) =>
        record.kind === 'deletion' ? [record.segmentId] : [],
      ),
    );
  }
  private async cleanup() {
    const deleted = this.tombstones();
    for (const [path, stored] of this.records) {
      const r = stored.record;
      const id =
        r.kind === 'capture' ? r.id : 'segmentId' in r ? r.segmentId : null;
      if (id && deleted.has(id) && r.kind !== 'deletion') {
        await this.check(this.scope);
        await this.files.remove(path, stored.content);
        this.records.delete(path);
      }
    }
  }
  segments(): PrivateJournalSegment[] {
    const deleted = this.tombstones();
    const all = [...this.records.values()];
    const correctionsBySegment = new Map<string, StoredRecord[]>();
    const extractionsByRevision = new Map<string, StoredRecord[]>();
    const proposals = new Map<
      string,
      z.infer<typeof ProposalWithEvidenceSchema>
    >();
    for (const stored of all) {
      const r = stored.record;
      if (r.kind === 'correction') {
        const list = correctionsBySegment.get(r.segmentId) ?? [];
        list.push(stored);
        correctionsBySegment.set(r.segmentId, list);
      } else if (r.kind === 'extraction') {
        const key = r.segmentId + r.revision;
        const list = extractionsByRevision.get(key) ?? [];
        list.push(stored);
        extractionsByRevision.set(key, list);
        r.proposals.forEach((p) => proposals.set(p.id, p));
      } else if (r.kind === 'legacy-proposal')
        proposals.set(r.proposal.id, r.proposal);
    }
    const links = new Map<
      string,
      Extract<JournalVaultRecord, { kind: 'decision' }>
    >();
    for (const { record: r } of all)
      if (r.kind === 'decision' && r.status === 'accepted') {
        const proposal = proposals.get(r.proposalId);
        if (
          proposal?.kind === 'link' &&
          proposal.observationId &&
          (!links.has(proposal.observationId) ||
            links.get(proposal.observationId)!.id < r.id)
        )
          links.set(proposal.observationId, r);
      }
    const captureIds = new Set(
      all.flatMap((r) => (r.record.kind === 'capture' ? [r.record.id] : [])),
    );
    this.unresolved = new Set(
      all.flatMap(({ record: r }) =>
        'segmentId' in r &&
        r.segmentId &&
        r.kind !== 'deletion' &&
        !deleted.has(r.segmentId) &&
        !captureIds.has(r.segmentId)
          ? [r.segmentId]
          : [],
      ),
    ).size;
    return all
      .flatMap((capture) => {
        const c = capture.record;
        if (c.kind !== 'capture' || deleted.has(c.id)) return [];
        const candidates = correctionsBySegment.get(c.id) ?? [];
        // Parents must exist. Missing parents are an incomplete download, not a new winner.
        const connected = new Set([capture.revision]);
        for (let pass = 0; pass < candidates.length; pass++)
          for (const candidate of candidates) {
            if (
              candidate.record.kind === 'correction' &&
              candidate.record.parents.every((p) => connected.has(p))
            )
              connected.add(candidate.revision);
          }
        if (candidates.some((r) => !connected.has(r.revision))) {
          this.unresolved++;
          return [];
        }
        const superseded = new Set(
          candidates.flatMap((r) =>
            r.record.kind === 'correction' ? r.record.parents : [],
          ),
        );
        const leaves = [capture, ...candidates]
          .filter((r) => !superseded.has(r.revision))
          .sort((a, b) => a.revision.localeCompare(b.revision));
        const text = (r: StoredRecord) =>
          r.record.kind === 'correction' && !r.record.revert
            ? r.body
            : capture.body;
        const current = leaves.length === 1 ? leaves[0]! : capture;
        const corrections = leaves.filter(
          (r) => r.record.kind === 'correction',
        );
        const extraction = (
          extractionsByRevision.get(c.id + current.revision) ?? []
        ).sort((a, b) => b.record.id.localeCompare(a.record.id))[0];
        const observations = (
          leaves.length === 1 && extraction?.record.kind === 'extraction'
            ? extraction.record.observations
            : []
        ).map((observation) => {
          const decision = links.get(observation.id);
          if (!decision) return observation;
          const link = LinkProposalPayloadSchema.safeParse(decision.payload);
          return link.success
            ? {
                ...observation,
                [link.data.target === 'project' ? 'projectId' : 'taskId']:
                  link.data.targetId,
                updatedAt: decision.at,
              }
            : observation;
        });
        return [
          {
            ...c.segment,
            transcript: capture.body,
            correctedTranscript:
              current.record.kind === 'correction' && !current.record.revert
                ? current.body
                : null,
            localDate: c.day.localDate,
            timeZone: c.day.timeZone,
            updatedAt: corrections.reduce(
              (at, r) =>
                r.record.kind === 'correction' && r.record.at > at
                  ? r.record.at
                  : at,
              c.segment.updatedAt,
            ),
            revisions: leaves.map((r) => r.revision),
            conflicts:
              leaves.length > 1
                ? leaves.map((r) => ({ revision: r.revision, text: text(r) }))
                : [],
            observations,
          },
        ];
      })
      .sort(
        (a, b) =>
          a.capturedAt.getTime() - b.capturedAt.getTime() ||
          a.id.localeCompare(b.id),
      );
  }
  async days(opts: { before?: string; limit?: number } = {}) {
    await this.refresh();
    const groups = new Map<string, PrivateJournalSegment[]>();
    for (const segment of this.segments()) {
      const list = groups.get(segment.localDate) ?? [];
      list.push(segment);
      groups.set(segment.localDate, list);
    }
    return [...groups]
      .filter(([date]) => !opts.before || date < opts.before)
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, opts.limit ?? 30)
      .map(([localDate, segments]) => {
        const first = segments[0]!;
        return {
          id: first.dayId,
          userId: this.owner,
          localDate,
          timeZone: first.timeZone,
          createdAt: first.createdAt,
          updatedAt: new Date(
            Math.max(...segments.map((s) => s.updatedAt.getTime())),
          ),
          segmentCount: segments.length,
          totalDurationMs: segments.reduce(
            (n, s) => n + (s.durationMs ?? 0),
            0,
          ),
          firstCapturedAt: first.capturedAt,
          lastCapturedAt: segments.at(-1)!.capturedAt,
          preview: (first.correctedTranscript ?? first.transcript)
            .replace(/\s+/g, ' ')
            .slice(0, 180),
        };
      });
  }
  async day(localDate: string) {
    const days = await this.days({ limit: Number.MAX_SAFE_INTEGER });
    const day = days.find((d) => d.localDate === localDate);
    return day
      ? {
          ...day,
          segments: this.segments().filter((s) => s.localDate === localDate),
        }
      : null;
  }
  capture(input: z.input<typeof CreateJournalSegmentSchema>) {
    return this.run(async () => {
      await this.reconcile();
      const parsed = CreateJournalSegmentSchema.parse(input);
      if (this.tombstones().has(parsed.id))
        throw new JournalVaultError(
          'deleted',
          'This capture was deleted on another device.',
        );
      const existing = this.segments().find((s) => s.id === parsed.id);
      if (existing) {
        if (
          existing.transcript !== parsed.transcript ||
          existing.localDate !== parsed.localDate
        )
          throw invalid();
        return existing;
      }
      const at = parsed.capturedAt;
      const dayId =
        this.segments().find((s) => s.localDate === parsed.localDate)?.dayId ??
        parsed.id;
      await this.commit(
        {
          version: 1,
          owner: this.owner,
          id: parsed.id,
          kind: 'capture',
          bodyHash: await this.files.hash(parsed.transcript),
          day: {
            id: dayId,
            userId: this.owner,
            localDate: parsed.localDate,
            timeZone: parsed.timeZone ?? null,
            createdAt: at,
            updatedAt: at,
          },
          segment: {
            id: parsed.id,
            dayId,
            userId: this.owner,
            capturedAt: at,
            durationMs: parsed.durationMs ?? null,
            source: parsed.source,
            engine: parsed.engine ?? null,
            createdAt: at,
            updatedAt: at,
          },
        },
        parsed.transcript,
      );
      await this.reindex();
      this.publish({});
      return this.segments().find((s) => s.id === parsed.id)!;
    });
  }
  correct(segmentId: string, text: string | null, expectedRevisions: string[]) {
    return this.run(async () => {
      await this.reconcile();
      const segment = this.segments().find((s) => s.id === segmentId);
      if (!segment)
        throw new JournalVaultError(
          'deleted',
          'The capture is unavailable or has been deleted.',
        );
      if (
        [...expectedRevisions].sort().join() !==
        [...segment.revisions].sort().join()
      )
        throw new JournalVaultError(
          'changed',
          'This capture changed on another device. Reload it before saving your correction.',
        );
      const { correctedTranscript } = CorrectJournalSegmentSchema.parse({
        correctedTranscript: text,
      });
      await this.commit(
        {
          version: 1,
          owner: this.owner,
          id: this.files.uuid(),
          kind: 'correction',
          segmentId,
          parents: expectedRevisions,
          at: new Date(),
          revert: correctedTranscript === null,
          bodyHash: await this.files.hash(correctedTranscript ?? ''),
        },
        correctedTranscript ?? '',
      );
      await this.reindex();
      this.publish({});
      return this.segments().find((s) => s.id === segmentId)!;
    });
  }
  delete(segmentId: string) {
    return this.run(async () => {
      await this.reconcile();
      if (!this.tombstones().has(segmentId))
        await this.commit({
          version: 1,
          owner: this.owner,
          id: segmentId,
          kind: 'deletion',
          segmentId,
          at: new Date(),
        });
      await this.cleanup();
      await this.reindex();
      this.publish({});
      return { ok: true as const };
    });
  }
  private async reindex() {
    const index = await this.index?.();
    if (!index) return;
    const scope = `${this.scope}:journal:${this.owner}`;
    const segments = this.segments().filter((s) => !s.conflicts.length);
    const ids = new Set(segments.map((s) => s.id));
    const inventory = new Map(
      (await index.inventory(scope, 'journal')).map((row) => [
        row.id,
        row.fingerprint,
      ]),
    );
    for (const id of inventory.keys())
      if (!ids.has(id)) await index.remove(scope, 'journal', id);
    for (const segment of segments) {
      const revision = segment.revisions[0]!;
      if (inventory.get(segment.id) === revision) continue;
      const document: IndexedDocument = {
        id: segment.id,
        kind: 'journal',
        path: segment.localDate,
        title: segment.localDate,
        body: segment.correctedTranscript ?? segment.transcript,
        revision,
        fingerprint: revision,
        modifiedAt: segment.capturedAt.getTime(),
      };
      await this.check(this.scope);
      await index.put(scope, document);
    }
  }
  /** Imports are replayable, preserve server timestamps/IDs, and verify each written file. */
  importLegacy(snapshot: JournalLegacySnapshot) {
    return this.run(async () => {
      await this.reconcile();
      const paths = new Set<string>();
      const commit = async (record: JournalVaultRecord, body = '') => {
        paths.add(await this.commit(record, body));
      };
      const days = snapshot.days.map((row) => JournalDaySchema.parse(row));
      const segments = snapshot.segments.map((row) =>
        JournalSegmentSchema.parse(row),
      );
      const observations = snapshot.observations.map((row) =>
        JournalObservationSchema.parse(row),
      );
      for (const day of days) {
        if (day.userId !== this.owner) throw invalid();
        await commit({
          version: 1,
          owner: this.owner,
          id: day.id,
          kind: 'legacy-day',
          day,
        });
      }
      for (const source of segments) {
        const day = days.find((d) => d.id === source.dayId);
        if (!day || source.userId !== this.owner) throw invalid();
        if (this.tombstones().has(source.id))
          throw new JournalVaultError(
            'deleted',
            'A migrated capture has since been deleted. Resume from the completed migration receipt.',
          );
        const { transcript, correctedTranscript, ...segment } = source;
        const base: JournalVaultRecord = {
          version: 1,
          owner: this.owner,
          id: source.id,
          kind: 'capture',
          day,
          segment,
          bodyHash: await this.files.hash(transcript),
        };
        await commit(base, transcript);
        let revision = await this.files.hash(
          await this.encode(base, transcript),
        );
        if (correctedTranscript !== null) {
          const correction: JournalVaultRecord = {
            version: 1,
            owner: this.owner,
            id: source.id,
            kind: 'correction',
            segmentId: source.id,
            parents: [revision],
            at: source.updatedAt,
            revert: false,
            bodyHash: await this.files.hash(correctedTranscript),
          };
          await commit(correction, correctedTranscript);
          revision = await this.files.hash(
            await this.encode(correction, correctedTranscript),
          );
        }
        const stamp = snapshot.extractions.find(
          (row) => row.segmentId === source.id,
        );
        const derived = observations.filter((o) => o.segmentId === source.id);
        if (derived.some((o) => o.userId !== this.owner)) throw invalid();
        if (stamp || derived.length) {
          const at = new Date(
            String(stamp?.extractedAt ?? source.updatedAt.toISOString()),
          );
          // Preserve stale evidence for the migration audit, but never quote it as current.
          await commit({
            version: 1,
            owner: this.owner,
            id: source.id,
            kind: 'extraction',
            segmentId: source.id,
            revision: at < source.updatedAt ? '0'.repeat(64) : revision,
            extractorVersion: String(stamp?.extractorVersion ?? 'legacy'),
            at,
            ...(stamp?.model ? { model: String(stamp.model) } : {}),
            ...(stamp?.error ? { error: String(stamp.error) } : {}),
            observations: derived,
            proposals: [],
            ...(stamp ? { legacyStamp: stamp } : {}),
          });
        }
      }
      for (const row of snapshot.proposals) {
        const proposal = ProposalSchema.parse(row);
        if (proposal.userId !== this.owner) throw invalid();
        const observation = observations.find(
          (o) => o.id === proposal.observationId,
        );
        const segment = segments.find((s) => s.id === observation?.segmentId);
        const day = days.find((d) => d.id === segment?.dayId);
        const evidence =
          observation && segment && day
            ? {
                segmentId: segment.id,
                localDate: day.localDate,
                capturedAt: segment.capturedAt,
                quote: (
                  segment.correctedTranscript ?? segment.transcript
                ).slice(observation.startOffset, observation.endOffset),
              }
            : null;
        await commit({
          version: 1,
          owner: this.owner,
          id: proposal.id,
          kind: 'legacy-proposal',
          segmentId: segment?.id ?? null,
          proposal: { ...proposal, evidence },
        });
      }
      const receipts: { path: string; hash: string; segmentId?: string }[] = [];
      for (const path of [...paths].sort()) {
        const record = this.records.get(path)!.record;
        const segmentId =
          record.kind === 'capture'
            ? record.id
            : 'segmentId' in record
              ? record.segmentId
              : null;
        receipts.push({
          path,
          hash: await this.files.hash(await this.files.read(path)),
          ...(segmentId ? { segmentId } : {}),
        });
      }
      await this.reindex();
      this.publish({});
      return {
        files: receipts,
        vaultDigest: await this.files.hash(JSON.stringify(receipts)),
      };
    });
  }
  activate(
    migrationId: string,
    sourceDigest: string,
    vaultDigest: string,
    files: { path: string; hash: string; segmentId?: string }[] = [],
  ) {
    return this.run(async () => {
      await this.commit({
        version: 1,
        owner: this.owner,
        id: migrationId,
        kind: 'activation',
        sourceDigest,
        vaultDigest,
        files,
      });
      this.publish({});
    });
  }
  activation() {
    return [...this.records.values()]
      .map((r) => r.record)
      .find((r) => r.kind === 'activation');
  }
  async verifyMigration(requireUploaded = false) {
    await this.refresh();
    const activation = this.activation();
    if (
      activation?.kind !== 'activation' ||
      (await this.files.hash(JSON.stringify(activation.files))) !==
        activation.vaultDigest
    )
      throw new JournalVaultError(
        'invalid',
        'The migration receipt could not be verified. Server originals have been preserved.',
      );
    const inventory = new Map(
      (await this.files.list()).map((file) => [file.path, file]),
    );
    const deleted = this.tombstones();
    const requireUpload = (path: string) => {
      if (requireUploaded && inventory.get(path)?.uploaded !== true)
        throw new JournalVaultError(
          'unavailable',
          'Wait until iCloud has uploaded all migrated Journal files before removing the server copy.',
        );
    };
    for (const file of activation.files) {
      if (!file.path.startsWith(this.root)) throw invalid();
      if (file.segmentId && deleted.has(file.segmentId)) {
        requireUpload(`${this.root}deletions/${file.segmentId}.md`);
        continue;
      }
      if (
        (await this.files.hash(await this.files.read(file.path))) !== file.hash
      )
        throw new JournalVaultError(
          'changed',
          'A migrated file changed outside Journal. Server originals have been preserved.',
        );
      requireUpload(file.path);
    }
    requireUpload(this.path(activation));
    return {
      migrationId: activation.id,
      vaultDigest: activation.vaultDigest,
      files: activation.files.length,
    };
  }
  async unextracted(version: string, limit = 25) {
    await this.refresh();
    const extracted = new Set(
      [...this.records.values()].flatMap(({ record: r }) =>
        r.kind === 'extraction' && r.extractorVersion === version
          ? [r.segmentId + r.revision]
          : [],
      ),
    );
    return this.segments()
      .filter(
        (s) => !s.conflicts.length && !extracted.has(s.id + s.revisions[0]),
      )
      .slice(0, limit);
  }
  writeExtraction(input: {
    segmentId: string;
    revision: string;
    extractorVersion: string;
    model?: string;
    error?: string;
    observations: z.infer<typeof JournalObservationSchema>[];
    proposals: z.infer<typeof ProposalWithEvidenceSchema>[];
  }) {
    return this.run(async () => {
      await this.reconcile();
      const segment = this.segments().find((s) => s.id === input.segmentId);
      if (
        !segment ||
        segment.conflicts.length ||
        segment.revisions[0] !== input.revision
      )
        throw new JournalVaultError(
          'changed',
          'The capture changed during extraction. Results were not applied.',
        );
      const words = segment.correctedTranscript ?? segment.transcript;
      if (
        input.observations.some(
          (o) =>
            o.userId !== this.owner ||
            o.segmentId !== segment.id ||
            o.startOffset < 0 ||
            o.endOffset > words.length ||
            o.endOffset <= o.startOffset,
        )
      )
        throw invalid();
      if (
        input.proposals.some(
          (p) =>
            p.userId !== this.owner ||
            p.evidence?.segmentId !== segment.id ||
            !input.observations.some((o) => o.id === p.observationId),
        )
      )
        throw invalid();
      // One completed result per revision/version, including empty/error results.
      if (
        [...this.records.values()].some(
          ({ record: r }) =>
            r.kind === 'extraction' &&
            r.segmentId === segment.id &&
            r.revision === input.revision &&
            r.extractorVersion === input.extractorVersion,
        )
      )
        return;
      await this.commit({
        ...input,
        version: 1,
        owner: this.owner,
        id: this.files.uuid(),
        kind: 'extraction',
        at: new Date(),
      });
      this.publish({});
    });
  }
  private proposalSnapshot() {
    const all = [...this.records.values()].map((r) => r.record);
    const segments = this.segments();
    const candidates = all.flatMap((r) =>
      r.kind === 'legacy-proposal'
        ? [r.proposal]
        : r.kind === 'extraction' &&
            segments.some(
              (s) =>
                s.id === r.segmentId &&
                s.revisions.length === 1 &&
                s.revisions[0] === r.revision,
            )
          ? r.proposals
          : [],
    );
    return candidates
      .filter(
        (p) =>
          !p.evidence ||
          (!this.tombstones().has(p.evidence.segmentId) &&
            (p.status !== 'pending' ||
              segments.some(
                (s) =>
                  s.id === p.evidence!.segmentId &&
                  s.observations.some((o) => o.id === p.observationId),
              ))),
      )
      .map((p) => {
        const decisions = all
          .filter((r) => r.kind === 'decision' && r.proposalId === p.id)
          .sort((a, b) => b.id.localeCompare(a.id));
        const decision =
          decisions.find(
            (r) => r.kind === 'decision' && r.status === 'accepted',
          ) ?? decisions[0];
        if (decision?.kind !== 'decision') return p;
        return {
          ...p,
          status:
            decision.status === 'accepting'
              ? ('pending' as const)
              : decision.status,
          payload: decision.payload,
          resultId: decision.resultId,
          rejectionReason: decision.reason,
          decidedAt: decision.at,
        };
      })
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }
  async proposals(status: 'pending' | 'all' = 'pending') {
    await this.refresh();
    return this.proposalSnapshot().filter(
      (p) => status === 'all' || p.status === 'pending',
    );
  }
  decide(
    input: {
      id: string;
      decision: 'accept' | 'reject';
      payload?: unknown;
      reason?: string;
    },
    publish: (
      proposalId: string,
      task: z.infer<typeof TaskProposalPayloadSchema>,
    ) => Promise<{ id: string }>,
    validateLink: (target: 'project' | 'task', id: string) => Promise<void>,
  ) {
    return this.run(async () => {
      await this.reconcile();
      const proposal = this.proposalSnapshot().find((p) => p.id === input.id);
      if (!proposal)
        throw new JournalVaultError(
          'unavailable',
          'The suggestion is no longer available.',
        );
      if (proposal.status !== 'pending') return proposal;
      if (proposal.evidence) {
        const segment = this.segments().find(
          (s) => s.id === proposal.evidence!.segmentId,
        );
        if (
          !segment ||
          segment.conflicts.length ||
          !segment.observations.some((o) => o.id === proposal.observationId)
        )
          throw new JournalVaultError(
            'changed',
            'The source words changed. Wait for the refreshed suggestion.',
          );
      }
      const payload = input.payload ?? proposal.payload;
      const accepting = [...this.records.values()]
        .map((r) => r.record)
        .find(
          (r) =>
            r.kind === 'decision' &&
            r.proposalId === proposal.id &&
            r.status === 'accepting',
        );
      if (accepting?.kind === 'decision') {
        if (input.decision === 'reject')
          throw new JournalVaultError(
            'changed',
            'This task may already have been added. Finish the pending Add to Tasks action before deciding again.',
          );
        if (JSON.stringify(accepting.payload) !== JSON.stringify(payload))
          throw new JournalVaultError(
            'changed',
            'Finish publishing the original task fields first. You can edit the resulting task afterward.',
          );
      }
      const base = {
        version: 1 as const,
        owner: this.owner,
        kind: 'decision' as const,
        proposalId: proposal.id,
        segmentId: proposal.evidence?.segmentId ?? null,
        at: new Date(),
        payload,
        reason: input.reason ?? null,
      };
      if (input.decision === 'reject') {
        await this.commit({
          ...base,
          id: this.files.uuid(),
          status: 'rejected',
          resultId: null,
        });
      } else {
        let resultId: string;
        if (proposal.kind === 'task') {
          const task = TaskProposalPayloadSchema.parse(payload);
          // Durable intent before the only content publication: selected task fields.
          await this.commit({
            ...base,
            id: this.files.uuid(),
            status: 'accepting',
            resultId: proposal.id,
          });
          resultId = (await publish(proposal.id, task)).id;
        } else if (proposal.kind === 'link') {
          const link = LinkProposalPayloadSchema.parse(payload);
          await validateLink(link.target, link.targetId);
          resultId = link.targetId;
        } else throw invalid();
        await this.commit({
          ...base,
          id: this.files.uuid(),
          status: 'accepted',
          resultId,
        });
      }
      this.publish({});
      return this.proposalSnapshot().find((p) => p.id === input.id)!;
    });
  }
  async search(query: string, limit = 30, offset = 0) {
    await this.refresh();
    const index = await this.index?.();
    if (!index)
      throw new JournalVaultError(
        'unavailable',
        'This device has no Journal search index.',
      );
    const scope = this.scope;
    const hits = await index.search(
      `${scope}:journal:${this.owner}`,
      'journal',
      query,
      limit,
      offset,
    );
    await this.check(scope);
    return hits;
  }
}

export interface JournalLegacySnapshot {
  days: unknown[];
  segments: unknown[];
  observations: unknown[];
  extractions: Record<string, unknown>[];
  proposals: unknown[];
}
