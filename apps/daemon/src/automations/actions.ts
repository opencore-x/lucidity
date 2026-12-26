/**
 * Carries out what an approved plan lists, from the model's proposals. The model holds no tool
 * that changes anything. Nothing here merges, publishes or sends.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { readNote, writeNote } from '@lucidity/notes';
import type { AutomationAction, AutomationRun, AutomationRunAction } from '@lucidity/shared';
import type { DraftPullRequest } from './draftPr.js';

const Title = z.string().trim().min(1).max(200);
const Text = z.string().min(1).max(20_000);
export const ProposalSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('create-task'), title: Title, description: z.string().max(4000).optional(), dueDate: z.iso.date().optional() }).strict(),
  z.object({ kind: z.literal('add-note'), title: Title, content: Text }).strict(),
  z.object({ kind: z.literal('draft-email'), subject: Title, body: Text }).strict(),
  z.object({
    kind: z.literal('draft-pr'),
    title: Title,
    body: z.string().max(8000).default(''),
    files: z.array(z.object({ path: z.string().min(1).max(200), content: z.string().max(50_000) }).strict()).min(1).max(10),
  }).strict(),
]);
export type ActionProposal = z.infer<typeof ProposalSchema>;

const SHAPES: Record<AutomationAction['kind'], string> = {
  'create-task': '{"kind":"create-task","title":"...","description":"optional","dueDate":"optional YYYY-MM-DD"}',
  'add-note': '{"kind":"add-note","title":"...","content":"Markdown"}',
  'draft-email': '{"kind":"draft-email","subject":"...","body":"plain text"}',
  'draft-pr': '{"kind":"draft-pr","title":"...","body":"...","files":[{"path":"name.md, relative to the approved folder","content":"the whole new file"}]}',
};

export function actionInstructions(actions: AutomationAction[]): string {
  return `The person approved these actions for this automation. You cannot carry them out: propose them, and code checks and does them.
${actions.map((action) => `- at most ${action.limit} of ${SHAPES[action.kind]}`).join('\n')}
Add them as "actions": [...] beside "summary". Propose one only when the instructions call for it, and never say in the summary that it happened.`;
}

export interface ActionDeps {
  api: { request<T>(endpoint: string, options?: RequestInit): Promise<T> };
  notesPath?: string;
  draftPr: DraftPullRequest;
  ledger: {
    get(key: string): { at: number; url?: string; detail?: string } | undefined;
    set(key: string, value: { at: number; url?: string; detail?: string }): void;
  };
  now?: () => number;
}

const REPEAT_MS = 24 * 60 * 60_000;
const hash = (...parts: string[]) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

/** A UUIDv7 that is the same for the same key, so the API cannot be given one task twice. */
export function stableId(key: string, at: number): string {
  const day = Math.floor(at / REPEAT_MS) * REPEAT_MS;
  const time = day.toString(16).padStart(12, '0');
  const rest = hash(key);
  return `${time.slice(0, 8)}-${time.slice(8)}-7${rest.slice(0, 3)}-8${rest.slice(3, 6)}-${rest.slice(6, 18)}`;
}

/** What one run is, however often it is retried: its events, or else the day it was asked for. */
const occurrence = (run: AutomationRun) =>
  run.event?.keys.join() ?? (run.trigger === 'manual' ? run.startedAt.slice(0, 10) : run.startedAt);

const fileName = (title: string) =>
  title.replace(/[\\/:*?"<>|#^[\]\n\r\t]+/g, ' ').replace(/\s+/g, ' ').replace(/^[. ]+/, '').trim().slice(0, 90) || 'Untitled';

export async function performActions(
  proposals: unknown[],
  approved: AutomationAction[],
  context: { run: AutomationRun; signal: AbortSignal },
  deps: ActionDeps,
): Promise<AutomationRunAction[]> {
  const { run, signal } = context;
  const now = deps.now ?? Date.now;
  const results: AutomationRunAction[] = [];
  const used = new Map<string, number>();
  for (const raw of proposals.slice(0, 20)) {
    signal.throwIfAborted();
    const parsed = ProposalSchema.safeParse(raw);
    const label = (raw ?? {}) as { kind?: unknown; title?: unknown; subject?: unknown };
    if (!parsed.success) {
      results.push({ kind: String(label.kind ?? 'unknown').slice(0, 40), status: 'refused',
        title: String(label.title ?? label.subject ?? 'Proposal').slice(0, 200), detail: 'It did not match what an action may contain.' });
      continue;
    }
    const proposal = parsed.data;
    const title = proposal.kind === 'draft-email' ? proposal.subject : proposal.title;
    const action = approved.find((entry) => entry.kind === proposal.kind);
    const index = used.get(proposal.kind) ?? 0;
    if (!action || index >= action.limit) {
      results.push({ kind: proposal.kind, status: 'refused', title,
        detail: action ? `Over the limit of ${action.limit} per run.` : 'This action is not in the approved plan.' });
      continue;
    }
    used.set(proposal.kind, index + 1);
    const named = hash(run.jobId, proposal.kind, title.toLowerCase().replace(/\s+/g, ' '));
    const earlier = deps.ledger.get(named);
    if (earlier && now() - earlier.at < REPEAT_MS) {
      results.push({ kind: proposal.kind, status: 'skipped', title, url: earlier.url,
        detail: `Already done in the last 24 hours. ${earlier.detail ?? ''}`.trim() });
      continue;
    }
    // By position, so a retry that words the same thing differently still lands on the first one.
    const slot = hash(run.jobId, proposal.kind, occurrence(run), String(index));
    try {
      const outcome = await perform(proposal, action, slot, run, deps, signal);
      if (outcome.status === 'done')
        deps.ledger.set(named, { at: now(), url: outcome.url, detail: outcome.detail });
      results.push({ kind: proposal.kind, title, ...outcome });
    } catch (error) {
      if (signal.aborted) throw error;
      results.push({ kind: proposal.kind, status: 'failed', title,
        detail: (error instanceof Error ? error.message : String(error)).split('\n')[0]!.slice(0, 300) });
    }
  }
  return results;
}

type Outcome = Pick<AutomationRunAction, 'status' | 'url' | 'detail'>;

async function perform(
  proposal: ActionProposal,
  action: AutomationAction,
  slot: string,
  run: AutomationRun,
  deps: ActionDeps,
  signal: AbortSignal,
): Promise<Outcome> {
  if (proposal.kind === 'create-task' && action.kind === 'create-task') {
    const id = stableId(slot, Date.parse(run.startedAt));
    const exists = await deps.api.request(`/api/tasks/${id}`, { signal }).then(
      () => true,
      (error) => {
        if (String(error).includes('(404)')) return false;
        throw error;
      },
    );
    if (exists) return { status: 'skipped', detail: `This run's task was already created (task ${id}).` };
    const task = await deps.api.request<{ identifier?: string }>('/api/tasks', {
      method: 'POST',
      signal,
      body: JSON.stringify({
        id,
        title: proposal.title,
        projectId: action.projectId,
        description: [proposal.description, `Created by the automation “${run.jobName}”.`].filter(Boolean).join('\n\n'),
        ...(proposal.dueDate ? { dueDate: proposal.dueDate } : {}),
      }),
    });
    return { status: 'done', detail: task.identifier ?? `Task ${id}` };
  }
  if (proposal.kind === 'add-note' && action.kind === 'add-note')
    return note(deps, `${action.folder}/${fileName(proposal.title)}.md`, slot,
      `# ${proposal.title}\n\n${proposal.content}\n\n_Added by the automation “${run.jobName}”._\n`);
  if (proposal.kind === 'draft-email' && action.kind === 'draft-email') {
    const to = action.to.join(',');
    const mailto = `mailto:${encodeURIComponent(to).replace(/%40/g, '@').replace(/%2C/g, ',')}?subject=${encodeURIComponent(proposal.subject)}&body=${encodeURIComponent(proposal.body.slice(0, 1500))}`;
    return note(deps, `${action.folder}/Email draft - ${fileName(proposal.subject)}.md`, slot,
      `# ${proposal.subject}\n\nDraft by the automation “${run.jobName}”. It has not been sent.\n\nTo: ${to || '(add a recipient)'}\nSubject: ${proposal.subject}\n\n${proposal.body}\n\n[Open in your mail app](${mailto})\n`);
  }
  if (proposal.kind === 'draft-pr' && action.kind === 'draft-pr')
    return deps.draftPr(proposal, action, { branch: `lucidity/automation-${slot.slice(0, 12)}`, jobName: run.jobName }, signal);
  return { status: 'refused', detail: 'This action does not match the approved plan.' };
}

/** Create only: an existing note is never overwritten. */
function note(deps: ActionDeps, path: string, slot: string, content: string): Outcome {
  if (!deps.notesPath) throw new Error('Set a notes folder on this computer first.');
  const marker = `<!-- lucidity-automation ${slot.slice(0, 24)} -->`;
  try {
    readNote(deps.notesPath, path);
    return { status: 'skipped', detail: `A note already exists at ${path}.` };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  writeNote(deps.notesPath, path, `${content}${marker}\n`, 'create');
  return { status: 'done', detail: path };
}

const VERB: Record<string, Record<string, string>> = {
  'create-task': { done: 'Created task', name: 'task' },
  'add-note': { done: 'Added note', name: 'note' },
  'draft-email': { done: 'Saved email draft (not sent)', name: 'email draft' },
  'draft-pr': { done: 'Opened draft PR', name: 'draft PR' },
};

export function reportActions(actions: AutomationRunAction[]): string {
  if (!actions.length) return '';
  const lines = actions.map((action) => {
    const what = action.status === 'done' ? VERB[action.kind]?.done ?? action.kind
      : `${action.status[0]!.toUpperCase()}${action.status.slice(1)} ${VERB[action.kind]?.name ?? action.kind}`;
    return `- ${what}: “${action.title}”${action.detail ? ` (${action.detail})` : ''}${action.url ? ` ${action.url}` : ''}`;
  });
  return `**Actions**\n${lines.join('\n')}`;
}
