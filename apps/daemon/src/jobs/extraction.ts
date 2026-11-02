import {
  buildExtractionPrompt,
  parseExtractionOutput,
  resolveObservations,
  createApiClient,
  type AgentExecutor,
  type ExtractionCatalogue,
} from '@lucidity/runtime';
import {
  EXTRACTOR_VERSION,
  LINK_AUTO_ACCEPT_CONFIDENCE,
} from '@lucidity/shared';
import type { WorkspaceModelPreferences } from '@lucidity/shared';
import { privateJournalBackend } from '@lucidity/notes';
import { uuidv7 } from 'uuidv7';
import type {
  Project,
  Task,
  ConnectionWithUser,
  JournalObservation,
  CreateProposal,
  ProposalWithEvidence,
} from '@lucidity/shared';
import type { DaemonConfig } from '../config.js';
import type { JobResult } from './runner.js';

/**
 * The extraction sweep: read the journal segments nobody has read yet, and turn each one
 * into observations linked to things that already exist.
 *
 * Deliberately a batch job rather than something on the capture path. Capture has to stay
 * instant and work with no signal — you are in a car, talking — so the model never sits
 * between speaking and the words being saved. Extraction catches up afterwards.
 *
 * One model call per segment, not per day. A segment is one thought; batching a whole day
 * into one call saves money and loses the thing that makes offsets work, because the model
 * then has to tell us which of four transcripts it was quoting.
 */

/** How many segments one sweep will read. A ceiling on the cost of a quiet week catching up. */
const DEFAULT_BATCH = 25;

/**
 * Extraction does NOT use `config.codeModel`.
 *
 * That setting is Opus at xhigh effort, which is right for a briefing or a coding turn and
 * disproportionate here: this is structured extraction against a rubric, and unlike the
 * daily jobs it runs once per *capture*, so a talkative day is a dozen calls rather than
 * one.
 *
 * The executor shells out to `claude -p` on the user's subscription, so the `costUsd` the
 * CLI reports is an API-equivalent estimate, not a charge — the real budget being spent is
 * rate-limit quota shared with the user's own interactive Claude Code. Still worth being
 * careful with, just not for the reason the number suggests.
 *
 * Measured on the same two real captures: Opus/xhigh $0.68 and 12 observations, Sonnet/
 * medium $0.40 and 8. Every quote landed correctly under both — the difference was
 * coverage, and specifically that Sonnet missed the value+unit pairs ("3 of us", "8
 * people") that quantified habits (M2 #61) will want. Two captures is not enough to settle
 * it; revisit with a week of real journal behind it.
 */
const EXTRACTION_MODEL = 'sonnet';
const EXTRACTION_EFFORT = 'medium' as const;

/** Catalogue sizes. Enough to link what someone actually talks about, bounded so a long
 *  task list can't push the transcript out of the model's attention. */
const MAX_PROJECTS = 60;
const MAX_TASKS = 80;
const MAX_PEOPLE = 40;

interface UnextractedSegment {
  id: string;
  transcript: string;
  capturedAt: string;
  localDate: string;
  revision?: string;
}

export interface ExtractionOptions {
  /** Cap on segments read this run. */
  limit?: number;
  /** Re-read anything not stamped with this version. Defaults to the shipped extractor. */
  extractorVersion?: string;
  /** Override the extraction model — for weighing quality against cost. */
  model?: string;
  /** Override the reasoning effort. */
  effort?: WorkspaceModelPreferences['effort'];
}

export async function runExtraction(
  config: DaemonConfig,
  executor: AgentExecutor,
  options: ExtractionOptions = {},
): Promise<JobResult> {
  const api = createApiClient({ apiUrl: config.apiUrl, apiKey: config.apiKey });
  const version = options.extractorVersion ?? EXTRACTOR_VERSION;
  const limit = options.limit ?? DEFAULT_BATCH;
  const model = options.model ?? EXTRACTION_MODEL;
  const effort = options.effort ?? EXTRACTION_EFFORT;

  const privateVault = await privateJournalBackend(
    (path) => api.request(path),
    config.notesPath,
    uuidv7,
  );
  const segments: UnextractedSegment[] = privateVault
    ? (await privateVault.unextracted(version, limit)).map((segment) => ({
        id: segment.id,
        transcript: segment.correctedTranscript ?? segment.transcript,
        capturedAt: segment.capturedAt.toISOString(),
        localDate: segment.localDate,
        revision: segment.revisions[0],
      }))
    : await api.request<UnextractedSegment[]>(
        `/api/journal/segments/unextracted?limit=${limit}&extractorVersion=${encodeURIComponent(version)}`,
      );

  if (segments.length === 0) {
    return { text: 'Nothing new to read in the journal.' };
  }

  const catalogue = await loadCatalogue(api);

  let extracted = 0;
  let observationCount = 0;
  let droppedCount = 0;
  let proposed = 0;
  let failed = 0;
  let costUsd = 0;
  const notes: string[] = [];

  for (const segment of segments) {
    const failure = async () => {
      if (privateVault)
        await privateVault.writeExtraction({
          segmentId: segment.id,
          revision: segment.revision!,
          extractorVersion: version,
          model,
          error: 'Extraction failed. Retry with a newer extractor version.',
          observations: [],
          proposals: [],
        });
      else
        await recordFailure(
          api,
          segment.id,
          version,
          model,
          'Extraction failed.',
        );
    };
    const { systemPrompt, userPrompt } = buildExtractionPrompt({
      transcript: segment.transcript,
      localDate: segment.localDate,
      capturedAt: segment.capturedAt,
      catalogue,
    });

    try {
      const result = await executor.run({
        systemPrompt,
        userPrompt,
        // Scoped to Claude: on another provider the job uses that provider's configured model.
        modelPreferences: { provider: 'claude', model, effort },
      });
      costUsd += result.costUsd ?? 0;

      const parsed = parseExtractionOutput(result.text);
      if (parsed.error) {
        // A reply we can't read is a failure, not an empty day. Recording it as "nothing
        // found" would quietly lose the segment forever — it would never come back round.
        await failure();
        failed += 1;
        notes.push('One capture returned an unreadable extraction.');
        continue;
      }

      const { observations, dropped } = resolveObservations(
        segment.transcript,
        parsed.observations,
        catalogue,
      );
      droppedCount += dropped.length;
      for (const _d of dropped) {
        // Logged rather than swallowed: a model that paraphrases instead of quoting shows
        // up here first, and silently dropping half its output would look like a model
        // that simply found less.
        console.warn(
          '[extraction] dropped an unquotable or duplicate observation',
        );
      }

      // A link the extractor isn't sure about must not be written as fact. Above the
      // threshold it's the boring obviously-right case (a mention resolving to a project you
      // already have) and asking about thirty a week is how a review queue gets switched off;
      // below it, the link is stripped here and offered as a proposal instead. That is the
      // whole "propose, never assert" rule, applied at the only point where it can be.
      const asserted = observations.map((o) =>
        o.confidence >= LINK_AUTO_ACCEPT_CONFIDENCE
          ? o
          : { ...o, projectId: null, taskId: null, personUserId: null },
      );

      const now = new Date();
      const written = privateVault
        ? {
            observations: asserted.map((o) => ({
              ...o,
              id: uuidv7(),
              segmentId: segment.id,
              userId: privateVault.owner,
              value: o.value ?? null,
              unit: o.unit ?? null,
              occurredAt: o.occurredAt ? new Date(o.occurredAt) : null,
              projectId: o.projectId ?? null,
              taskId: o.taskId ?? null,
              personUserId: o.personUserId ?? null,
              createdAt: now,
              updatedAt: now,
            })),
          }
        : await api.request<{ observations: JournalObservation[] }>(
            `/api/journal/segments/${segment.id}/observations`,
            {
              method: 'PUT',
              body: JSON.stringify({
                extractorVersion: version,
                model,
                observations: asserted,
              }),
            },
          );

      const privateProposals: ProposalWithEvidence[] = [];
      proposed += await offerProposals(
        api,
        observations,
        written.observations ?? [],
        catalogue,
        version,
        privateVault
          ? async (proposal) => {
              const observation = written.observations.find(
                (o) => o.id === proposal.observationId,
              )!;
              privateProposals.push({
                ...proposal,
                id: uuidv7(),
                userId: privateVault.owner,
                status: 'pending',
                observationId: observation.id,
                resultId: null,
                rejectionReason: null,
                decidedAt: null,
                createdAt: now,
                updatedAt: now,
                evidence: {
                  segmentId: segment.id,
                  localDate: segment.localDate,
                  capturedAt: new Date(segment.capturedAt),
                  quote: segment.transcript.slice(
                    observation.startOffset,
                    observation.endOffset,
                  ),
                },
              });
            }
          : undefined,
      );
      if (privateVault)
        await privateVault.writeExtraction({
          segmentId: segment.id,
          revision: segment.revision!,
          extractorVersion: version,
          model,
          observations: written.observations,
          proposals: privateProposals,
        });

      extracted += 1;
      observationCount += observations.length;
    } catch (err) {
      failed += 1;
      notes.push(
        'One capture could not be processed; its source record is unchanged.',
      );
      // Best-effort — if the API is what's broken, this write fails too and the segment
      // stays in the queue, which is the right outcome for an outage.
      await failure().catch(() => {});
    }
  }

  const lines = [
    `Read ${extracted} of ${segments.length} journal ${segments.length === 1 ? 'capture' : 'captures'}.`,
    `${observationCount} observation${observationCount === 1 ? '' : 's'} written.`,
  ];
  if (droppedCount > 0)
    lines.push(`${droppedCount} dropped (unquotable or duplicate).`);
  if (proposed > 0)
    lines.push(`${proposed} waiting for you to accept or reject.`);
  if (failed > 0)
    lines.push(`${failed} failed:`, ...notes.map((n) => `  ${n}`));

  return { text: lines.join('\n'), costUsd: costUsd || undefined };
}

/**
 * Records that a pass failed, so the segment doesn't sit in the queue being retried on
 * every sweep. See the `error` field's note in the shared schema: a transcript the model
 * chokes on tends to keep choking it, and bumping the version is the deliberate way to
 * make it try again.
 */
function recordFailure(
  api: { request<T>(endpoint: string, options?: RequestInit): Promise<T> },
  segmentId: string,
  extractorVersion: string,
  model: string,
  error: string,
): Promise<unknown> {
  return api.request(`/api/journal/segments/${segmentId}/observations`, {
    method: 'PUT',
    body: JSON.stringify({
      extractorVersion,
      model,
      error: error.slice(0, 500),
      observations: [],
    }),
  });
}

/**
 * The things an observation may link to. Fetched once per sweep, not per segment — the
 * catalogue doesn't change while a batch runs, and it's the same few hundred rows every
 * time.
 */
async function loadCatalogue(api: {
  request<T>(endpoint: string, options?: RequestInit): Promise<T>;
}): Promise<ExtractionCatalogue> {
  // `/api/projects` and `/api/connections` return bare arrays; `/api/tasks` returns
  // `{ tasks, total }`. Not a shape worth unifying from here — just don't assume.
  const [projects, taskPage, connections] = await Promise.all([
    api.request<Project[]>('/api/projects').catch(() => []),
    // Open work only, asked for at the server rather than filtered here: the list endpoint
    // defaults to 50 of everything, so filtering client-side would mean a catalogue built
    // from whichever 50 tasks happened to come back, most of them long finished.
    api
      .request<{
        tasks: Task[];
      }>(`/api/tasks?status=pending&limit=${MAX_TASKS}`)
      .catch(() => ({ tasks: [] })),
    api.request<ConnectionWithUser[]>('/api/connections').catch(() => []),
  ]);

  return {
    projects: projects
      .filter((p) => !p.isArchived)
      .slice(0, MAX_PROJECTS)
      .map((p) => ({
        id: p.id,
        name: p.name,
        ...(p.description ? { hint: p.description.slice(0, 80) } : {}),
      })),
    tasks: (taskPage.tasks ?? [])
      .slice(0, MAX_TASKS)
      .map((t) => ({ id: t.id, name: t.title })),
    people: connections.slice(0, MAX_PEOPLE).map((c) => ({
      id: c.user.id,
      name: c.user.name ?? c.user.handle ?? 'someone',
      ...(c.user.handle ? { hint: `@${c.user.handle}` } : {}),
    })),
  };
}

/**
 * Turning what was read into things a person can say yes or no to.
 *
 * Two sources, and only two on purpose. A commitment ("I'll send the quote tomorrow") becomes
 * a task proposal, because that is a thing you would otherwise have to remember to type. A
 * low-confidence link becomes a link proposal, because the extractor guessed and a guess
 * written as fact is the one failure this milestone is built to avoid.
 *
 * Everything else — activities, facts, confident links — is stored and never queued. Volume is
 * the real risk in #370: a talkative day could throw off thirty proposals, and thirty
 * notifications is a feature people switch off in a week.
 */
async function offerProposals(
  api: { request<T>(endpoint: string, options?: RequestInit): Promise<T> },
  resolved: {
    kind: string;
    label: string;
    confidence: number;
    startOffset: number;
    projectId?: string | null;
    taskId?: string | null;
  }[],
  written: JournalObservation[],
  catalogue: ExtractionCatalogue,
  version: string,
  save?: (proposal: CreateProposal) => Promise<void>,
): Promise<number> {
  // The API mints ids, so the two lists are matched on the span they quote. `startOffset` is
  // unique per (kind, span) after deduping, which is what makes this safe.
  const idFor = (o: { kind: string; startOffset: number }) =>
    written.find((w) => w.kind === o.kind && w.startOffset === o.startOffset)
      ?.id;

  const wanted: CreateProposal[] = [];

  for (const o of resolved) {
    const observationId = idFor(o);
    if (!observationId) continue;

    if (o.kind === 'commitment') {
      wanted.push({
        kind: 'task',
        summary: o.label,
        confidence: o.confidence,
        payload: {
          title: o.label,
          ...(o.projectId ? { projectId: o.projectId } : {}),
        },
        observationId,
        source: `extractor-${version}`,
      });
      continue;
    }

    if (o.confidence >= LINK_AUTO_ACCEPT_CONFIDENCE) continue;

    const target = o.projectId
      ? { target: 'project' as const, id: o.projectId }
      : o.taskId
        ? { target: 'task' as const, id: o.taskId }
        : null;
    if (!target) continue;

    const name =
      (target.target === 'project' ? catalogue.projects : catalogue.tasks).find(
        (e) => e.id === target.id,
      )?.name ?? 'something you have';

    wanted.push({
      kind: 'link',
      summary: `${o.label} — about ${name}?`,
      confidence: o.confidence,
      payload: { target: target.target, targetId: target.id, targetName: name },
      observationId,
      source: `extractor-${version}`,
    });
  }

  let created = 0;
  for (const proposal of wanted) {
    try {
      if (save) await save(proposal);
      else
        await api.request('/api/proposals', {
          method: 'POST',
          body: JSON.stringify(proposal),
        });
      created += 1;
    } catch (err) {
      // A proposal that fails to save is not worth failing the segment over — the observation
      // is stored either way, and the sweep re-offers on the next version bump.
      console.warn('[extraction] could not persist a suggestion');
    }
  }
  return created;
}
