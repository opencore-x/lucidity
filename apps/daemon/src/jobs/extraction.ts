import {
  buildExtractionPrompt,
  parseExtractionOutput,
  resolveObservations,
  createApiClient,
  type AgentExecutor,
  type ExtractionCatalogue,
} from '@lucidity/runtime';
import { EXTRACTOR_VERSION } from '@lucidity/shared';
import type { Project, Task, ConnectionWithUser } from '@lucidity/shared';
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
}

export interface ExtractionOptions {
  /** Cap on segments read this run. */
  limit?: number;
  /** Re-read anything not stamped with this version. Defaults to the shipped extractor. */
  extractorVersion?: string;
}

export async function runExtraction(
  config: DaemonConfig,
  executor: AgentExecutor,
  options: ExtractionOptions = {},
): Promise<JobResult> {
  const api = createApiClient({ apiUrl: config.apiUrl, apiKey: config.apiKey });
  const version = options.extractorVersion ?? EXTRACTOR_VERSION;
  const limit = options.limit ?? DEFAULT_BATCH;

  const segments = await api.request<UnextractedSegment[]>(
    `/api/journal/segments/unextracted?limit=${limit}&extractorVersion=${encodeURIComponent(version)}`,
  );

  if (segments.length === 0) {
    return { text: 'Nothing new to read in the journal.' };
  }

  const catalogue = await loadCatalogue(api);

  let extracted = 0;
  let observationCount = 0;
  let droppedCount = 0;
  let failed = 0;
  let costUsd = 0;
  const notes: string[] = [];

  for (const segment of segments) {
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
        model: config.codeModel,
        effort: config.codeEffort,
      });
      costUsd += result.costUsd ?? 0;

      const parsed = parseExtractionOutput(result.text);
      if (parsed.error) {
        // A reply we can't read is a failure, not an empty day. Recording it as "nothing
        // found" would quietly lose the segment forever — it would never come back round.
        await recordFailure(api, segment.id, version, config.codeModel, parsed.error);
        failed += 1;
        notes.push(`${segment.localDate}: could not read the reply — ${parsed.error}`);
        continue;
      }

      const { observations, dropped } = resolveObservations(
        segment.transcript,
        parsed.observations,
        catalogue,
      );
      droppedCount += dropped.length;
      for (const d of dropped) {
        // Logged rather than swallowed: a model that paraphrases instead of quoting shows
        // up here first, and silently dropping half its output would look like a model
        // that simply found less.
        console.warn(`[extraction] dropped "${d.label}" — ${d.reason}`);
      }

      await api.request(`/api/journal/segments/${segment.id}/observations`, {
        method: 'PUT',
        body: JSON.stringify({
          extractorVersion: version,
          model: config.codeModel,
          observations,
        }),
      });

      extracted += 1;
      observationCount += observations.length;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failed += 1;
      notes.push(`${segment.localDate}: ${message}`);
      // Best-effort — if the API is what's broken, this write fails too and the segment
      // stays in the queue, which is the right outcome for an outage.
      await recordFailure(api, segment.id, version, config.codeModel, message).catch(() => {});
    }
  }

  const lines = [
    `Read ${extracted} of ${segments.length} journal ${segments.length === 1 ? 'capture' : 'captures'}.`,
    `${observationCount} observation${observationCount === 1 ? '' : 's'} written.`,
  ];
  if (droppedCount > 0) lines.push(`${droppedCount} dropped as unquotable.`);
  if (failed > 0) lines.push(`${failed} failed:`, ...notes.map((n) => `  ${n}`));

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
  const [projects, tasks, connections] = await Promise.all([
    api.request<Project[]>('/api/projects').catch(() => []),
    api.request<Task[]>('/api/tasks').catch(() => []),
    api.request<ConnectionWithUser[]>('/api/connections').catch(() => []),
  ]);

  return {
    projects: projects.slice(0, MAX_PROJECTS).map((p) => ({
      id: p.id,
      name: p.name,
      ...(p.description ? { hint: p.description.slice(0, 80) } : {}),
    })),
    // Open work only. A finished task is not something you're about to mention, and a
    // year of completed tasks would crowd out the transcript.
    tasks: tasks
      .filter((t) => t.status !== 'completed')
      .slice(0, MAX_TASKS)
      .map((t) => ({ id: t.id, name: t.title })),
    people: connections
      .slice(0, MAX_PEOPLE)
      .map((c) => ({
        id: c.user.id,
        name: c.user.name ?? c.user.handle ?? 'someone',
        ...(c.user.handle ? { hint: `@${c.user.handle}` } : {}),
      })),
  };
}
