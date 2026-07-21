import { z } from 'zod';
import { uuidv7 } from 'uuidv7';
import { FleetPlanSchema, type FleetPlan } from '@lucidity/shared';

/**
 * The conductor's planning brain, kept pure so it's unit-testable without a model or a repo.
 *
 * A `conduct` `plan` turn asks the lead to decompose a goal into independent workers; this
 * module builds that prompt, parses the lead's JSON answer into a validated {@link FleetPlan}
 * (minting a stable workerId per worker), and derives the owned-path overlaps that become the
 * Fan-out card's ⚠ and the reason a merge order exists. Nothing here runs code or touches git.
 */

/** The lead's JSON, before we mint ids — what we ask the model to emit. Lenient on purpose:
 *  a missing mergeOrder falls back to array order, so a terse model still yields a usable plan. */
const RawWorkerSchema = z.object({
  title: z.string().min(1).max(200),
  brief: z.string().min(1).max(8000),
  ownedPaths: z.array(z.string()).max(200).default([]),
  mergeOrder: z.number().int().optional(),
});
const RawPlanSchema = z.object({
  workers: z.array(RawWorkerSchema).min(1).max(16),
  maxParallel: z.number().int().positive().max(16).optional(),
});

export function buildConductPlanPrompt(goal: string): string {
  return [
    'You are the lead engineer of a small fleet of coding agents working in one repository.',
    'Decompose the goal below into independent WORKERS that can each run in its own git worktree.',
    '',
    'Rules:',
    '- Prefer the FEWEST workers that cleanly cover the goal. A goal that is really one coherent',
    '  change is ONE worker — do not split for the sake of it.',
    '- Give each worker a set of owned paths (files or directories it may touch). Keep owned',
    '  paths DISJOINT between workers wherever you can; two workers that must touch the same file',
    '  will be integrated one after another, so note that by giving them different merge orders.',
    '- `mergeOrder` is the order their branches integrate back (lower first). Put a worker whose',
    '  work others build on earlier.',
    '',
    'Answer with a short sentence of reasoning, then a single fenced ```json block of the form:',
    '{ "workers": [ { "title": "...", "brief": "the full instruction for this worker",',
    '  "ownedPaths": ["path/or/dir", "..."], "mergeOrder": 1 } ] }',
    '',
    `GOAL: ${goal}`,
  ].join('\n');
}

/** Strip a path down to what it "covers" for overlap purposes — drop a trailing glob/slash. */
function pathBase(p: string): string {
  return p
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/\*\*?$/, '')
    .replace(/\/+$/, '');
}

/** Do two owned-path entries cover any of the same tree — the same file, or one a directory of
 *  the other? (`src/config.ts` vs `src/config.ts`; `src` vs `src/config.ts`.) */
export function pathsOverlap(a: string, b: string): boolean {
  const x = pathBase(a);
  const y = pathBase(b);
  if (!x || !y) return false;
  return x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}

/** Every worker pair whose owned paths intersect, with the offending paths — the Fan-out card's
 *  ⚠, and what tells the runner these two must integrate sequentially rather than race a merge. */
export function detectOverlaps(
  workers: FleetPlan['workers'],
): FleetPlan['overlaps'] {
  const out: NonNullable<FleetPlan['overlaps']> = [];
  for (let i = 0; i < workers.length; i++) {
    for (let j = i + 1; j < workers.length; j++) {
      const paths: string[] = [];
      for (const pa of workers[i]!.ownedPaths) {
        for (const pb of workers[j]!.ownedPaths) {
          if (pathsOverlap(pa, pb)) paths.push(pathBase(pa));
        }
      }
      if (paths.length) {
        out.push({
          a: workers[i]!.workerId,
          b: workers[j]!.workerId,
          paths: [...new Set(paths)],
        });
      }
    }
  }
  return out.length ? out : undefined;
}

/** Pull the first JSON object out of the lead's answer — a fenced ```json block if present,
 *  else the first balanced `{…}`. Returns the raw string or throws a readable error. */
function extractJson(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start !== -1 && end > start) return text.slice(start, end + 1);
  throw new Error('the plan had no JSON block');
}

/**
 * Parse the lead's answer into a validated FleetPlan, minting a stable `workerId` (uuidv7) per
 * worker — the id doubles as the fleet subtask's id and the stream id its code frames arrive
 * under. `genId` is injectable so tests get deterministic ids. Throws on unparseable output.
 */
export function parseFleetPlan(
  modelText: string,
  opts: { goal: string; genId?: () => string },
): FleetPlan {
  const genId = opts.genId ?? uuidv7;
  const raw = RawPlanSchema.parse(JSON.parse(extractJson(modelText)));
  const workers = raw.workers.map((w, i) => ({
    workerId: genId(),
    title: w.title,
    brief: w.brief,
    ownedPaths: w.ownedPaths,
    mergeOrder: w.mergeOrder ?? i + 1,
  }));
  const plan: FleetPlan = {
    goal: opts.goal,
    workers,
    overlaps: detectOverlaps(workers),
    maxParallel: raw.maxParallel,
  };
  // Validate the assembled plan against the wire schema before it leaves the daemon.
  return FleetPlanSchema.parse(plan);
}

/** Workers in the order their branches should integrate (lower mergeOrder first, stable). */
export function integrationOrder(plan: FleetPlan): FleetPlan['workers'] {
  return [...plan.workers].sort((a, b) => a.mergeOrder - b.mergeOrder);
}
