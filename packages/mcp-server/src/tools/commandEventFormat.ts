/**
 * How recorded Fast mode and Chat instructions read, shared by the get_command_events tool and
 * `pnpm fastmode:log`: grouped by the sentence they came from, each row with what read it, what it
 * acted on, what it answers, and what Jev said.
 */

export interface CommandEvent {
  id: string;
  mode: 'fast' | 'chat';
  heard: string;
  handledBy: 'phone' | 'jev' | 'lucid';
  did: string | null;
  reply: string | null;
  ms: number | null;
  screen: string | null;
  outcome: string;
  detail: string | null;
  createdAt: string;
  updatedAt?: string;
  turnId?: string | null;
  step?: number | null;
  replyTo?: string | null;
  rule?: string | null;
  target?: { kind: string; id?: string; title?: string } | null;
  context?: { sheetTaskId?: string; sheetTaskTitle?: string; projectId?: string; milestoneId?: string; screenTitle?: string } | null;
  jev?: { calls: (Record<string, string> | string)[]; attempts: number; gatherMs: number; jevMs: number } | null;
}

/** The end of an id, enough to tell rows apart and to follow "answers #…" back to its question. */
const short = (id: string) => `#${id.replace(/-/g, '').slice(-6)}`;
const time = (at: string) => new Date(at).toISOString().replace(/\.\d{3}Z$/, 'Z');

function jevText(jev: NonNullable<CommandEvent['jev']>): string {
  const calls = jev.calls.map((call) => (typeof call === 'string'
    ? `failed ${call}`
    : Object.entries(call).map(([question, answer]) => `${question}=${answer}`).join(' ')));
  return `jev ${calls.join(' | ')} (${jev.attempts} attempt${jev.attempts === 1 ? '' : 's'}, gather ${jev.gatherMs}ms, jev ${jev.jevMs}ms)`;
}

function row(e: CommandEvent): string {
  const read = e.rule && e.rule !== e.handledBy ? `${e.handledBy} ${e.rule}` : e.handledBy;
  const parts = [
    short(e.id),
    e.step ? `step ${e.step}` : '',
    `"${e.heard}"`,
    `→ ${read}${e.did ? ` did ${e.did}` : ''}`,
    e.outcome,
    e.ms != null ? `${e.ms}ms` : '',
    e.replyTo ? `answers ${short(e.replyTo)}` : '',
    e.target ? `${e.target.kind}${e.target.title ? ` "${e.target.title}"` : ''}${e.target.id ? ` ${e.target.id}` : ''}` : '',
    e.reply ? `reply "${e.reply}"` : '',
    e.detail ? `(${e.detail})` : '',
    e.jev ? jevText(e.jev) : '',
  ];
  return parts.filter(Boolean).join(' · ');
}

/** What the person was looking at when they said it. */
function where(e: CommandEvent): string {
  const c = e.context ?? {};
  return [
    e.screen ? `on ${e.screen}` : '',
    c.screenTitle ? `"${c.screenTitle}"` : '',
    c.sheetTaskTitle ? `with the task "${c.sheetTaskTitle}" open${c.sheetTaskId ? ` ${c.sheetTaskId}` : ''}` : 'no task open',
  ].filter(Boolean).join(' ');
}

/**
 * One block per sentence, oldest first: a header with when, where and what was open, then one
 * line per row it led to. Rows recorded before turns existed stand alone.
 */
export function formatCommandEvents(events: CommandEvent[]): string {
  const turns = new Map<string, CommandEvent[]>();
  for (const e of events) {
    const key = e.turnId ?? e.id;
    turns.set(key, [...(turns.get(key) ?? []), e]);
  }
  return [...turns.values()].map((rows) => {
    const first = rows[0]!;
    const known = first.context !== undefined && first.context !== null;
    const header = `${time(first.createdAt)} [${first.mode}] ${known ? where(first) : first.screen ? `on ${first.screen}` : ''}`.trim();
    return [header, ...rows.map((e) => `  ${row(e)}`)].join('\n');
  }).join('\n');
}

/**
 * The numbers a review starts from: sentences, rows, the share the phone read by itself, Jev's
 * median and slowest turn, and every outcome that wasn't a plain success.
 */
export function summarizeCommandEvents(events: CommandEvent[]): string {
  if (!events.length) return 'No instructions recorded in that period.';
  const fast = events.filter((e) => e.mode === 'fast');
  const turns = new Set(events.map((e) => e.turnId ?? e.id)).size;
  const phone = fast.filter((e) => e.handledBy === 'phone').length;
  const jevMs = fast.filter((e) => e.handledBy === 'jev' && e.ms != null).map((e) => e.ms!).sort((a, b) => a - b);
  const outcomes = new Map<string, number>();
  for (const e of events) if (!['done', 'answered', 'handed_to_chat'].includes(e.outcome)) outcomes.set(e.outcome, (outcomes.get(e.outcome) ?? 0) + 1);
  const handoffs = events.filter((e) => e.mode === 'chat' && e.rule?.startsWith('handoff:'));
  const answered = handoffs.filter((e) => e.outcome === 'answered');
  const elapsed = answered.filter((e) => e.ms != null).map((e) => e.ms!).sort((a, b) => a - b);
  return [
    `${events.length} rows from ${turns} sentence${turns === 1 ? '' : 's'}`,
    fast.length ? `phone read ${phone} of ${fast.length} Fast mode rows (${Math.round((phone / fast.length) * 100)}%)` : '',
    jevMs.length ? `Jev median ${jevMs[Math.floor(jevMs.length / 2)]}ms, slowest ${jevMs.at(-1)}ms` : '',
    handoffs.length ? `handoffs ${handoffs.length} (${handoffs.filter((e) => e.rule === 'handoff:auto:v1').length} automatic), ${answered.length} agent replies received (completion not verified)${elapsed.length ? `, median ${elapsed[Math.floor(elapsed.length / 2)]}ms from original request` : ''}` : '',
    outcomes.size ? `not done: ${[...outcomes].map(([o, n]) => `${o} ${n}`).join(', ')}` : 'no failures or pending replies recorded',
  ].filter(Boolean).join('; ') + '.';
}
