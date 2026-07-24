import type { WorkerStatus } from '@lucidity/shared';
import { getSharedRoomClient, type AskCallbacks } from '@/lib/roomClient';

/**
 * The Lead: what happens to a message you type at the fleet board.
 *
 * Before this, the board's composer had exactly one behaviour — every message became a new
 * worker. So asking "what did worker 1 say?" spawned a worker that had never met worker 1 and
 * replied that it had no clue. The board needs to route, not just spawn.
 *
 * Three outcomes, because two aren't enough: new work SPAWNS, a refinement of work already
 * running STEERS that worker, and a question about the fleet is just ANSWERED — no agent, no
 * branch, no PR. Every one of them is correctable in a tap, because a router that can't be
 * overruled is worse than no router.
 */

export type LeadDecision =
  | { action: 'spawn'; title?: string; alternativeWorkerId?: string }
  | { action: 'steer'; workerId: string }
  | { action: 'answer'; answer: string };

export interface LeadWorkerView {
  workerId: string;
  title: string;
  status: WorkerStatus;
  /** The worker's last reply, so a question about it can be answered without asking it. */
  lastReply?: string;
}

/** Lucid answers slower than you type. Past this we just spawn — never make someone wait to
 *  find out whether their work was accepted. */
const ROUTE_TIMEOUT_MS = 9_000;

function roster(workers: LeadWorkerView[]): string {
  if (workers.length === 0) return 'There are no workers yet.';
  return workers
    .map((w, i) => {
      const said = w.lastReply?.replace(/\s+/g, ' ').trim().slice(0, 240);
      return `${i + 1}. id=${w.workerId} · "${w.title}" · ${w.status}${said ? `\n   last said: "${said}"` : ''}`;
    })
    .join('\n');
}

export function buildLeadPrompt(message: string, workers: LeadWorkerView[]): string {
  return [
    'You are the dispatcher for a squad of coding agents. Someone typed a message at the squad board.',
    'Decide what should happen to it. Answer with ONLY a JSON object — no prose, no code fence.',
    '',
    'The workers:',
    roster(workers),
    '',
    'The message:',
    `"""${message}"""`,
    '',
    '{"action":"spawn"|"steer"|"answer","workerId":"...","title":"...","answer":"...","alternativeWorkerId":"..."}',
    '',
    '- "answer" when the message is a QUESTION ABOUT THE SQUAD — what a worker did, said, or is',
    '  doing, which worker owns what, how many are running. Answer it directly in "answer" (max 2',
    '  sentences) from the worker information above. A question that actually asks for new code is',
    '  not this.',
    '- "steer" when the message continues, corrects, or refines what an existing worker is already',
    '  doing. Put that worker\'s id in "workerId".',
    '- "spawn" for anything else — new, separable work. Put a short imperative title (max 6 words)',
    '  in "title". If one existing worker was a close call, put its id in "alternativeWorkerId".',
    '',
    'When unsure, choose "spawn".',
  ].join('\n');
}

/**
 * A card title has one line to say which worker this is. The prompt asks for six words and the
 * chat model cheerfully returns the whole brief back, so clamp it here instead of trusting it —
 * the board is unreadable when every card is a paragraph.
 */
export function clampTitle(raw: string): string {
  const words = raw.trim().replace(/\s+/g, ' ').split(' ');
  const short = words.slice(0, 6).join(' ');
  return (short.length > 44 ? `${short.slice(0, 43).trimEnd()}…` : short) || raw.trim();
}

/** Pull the decision out of a reply that may be wrapped in prose or a code fence. */
export function parseLeadDecision(
  raw: string,
  workers: LeadWorkerView[],
): LeadDecision | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const o = parsed as Record<string, unknown>;
  const known = (id: unknown): string | undefined =>
    typeof id === 'string' && workers.some((w) => w.workerId === id) ? id : undefined;

  if (o.action === 'answer' && typeof o.answer === 'string' && o.answer.trim()) {
    return { action: 'answer', answer: o.answer.trim() };
  }
  if (o.action === 'steer') {
    // A steer to a worker that doesn't exist is worse than a spawn — it would silently vanish.
    const workerId = known(o.workerId);
    if (workerId) return { action: 'steer', workerId };
    return { action: 'spawn' };
  }
  if (o.action === 'spawn') {
    return {
      action: 'spawn',
      ...(typeof o.title === 'string' && o.title.trim()
        ? { title: clampTitle(o.title) }
        : {}),
      ...(known(o.alternativeWorkerId)
        ? { alternativeWorkerId: known(o.alternativeWorkerId)! }
        : {}),
    };
  }
  return null;
}

/**
 * Ask Lucid where this message goes. Runs on the chat model (cheap/fast), NOT a coding turn.
 * Every failure path — no client, bad JSON, an error, or simply too slow — falls back to
 * spawning, which is what the board did before the Lead existed.
 */
export async function decideRoute(
  message: string,
  workers: LeadWorkerView[],
): Promise<LeadDecision> {
  const client = getSharedRoomClient();
  if (!client) return { action: 'spawn' };
  // With nothing running there is nothing to steer and nothing to be asked about.
  if (workers.length === 0) return { action: 'spawn' };

  return new Promise<LeadDecision>((resolve) => {
    let settled = false;
    const done = (d: LeadDecision) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(d);
    };
    const timer = setTimeout(() => done({ action: 'spawn' }), ROUTE_TIMEOUT_MS);
    const cb: AskCallbacks = {
      onDelta: () => {},
      onDone: (full) => done(parseLeadDecision(full, workers) ?? { action: 'spawn' }),
      onError: () => done({ action: 'spawn' }),
    };
    try {
      client.ask(buildLeadPrompt(message, workers), cb);
    } catch {
      done({ action: 'spawn' });
    }
  });
}
