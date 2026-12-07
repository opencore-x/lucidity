import { Hono } from 'hono';
import {
  JevDecisionClient,
  friendlyDate,
  interpretCommand,
  localDays,
  referencedDays,
  replyFor,
  type CommandCandidateTask,
  type CommandPlan,
  type DecisionClient,
  type ListScope,
} from '@lucidity/decisions';
import {
  COMMAND_DESTINATIONS,
  CommandRequestSchema,
  CommandStepSchema,
  type CommandResponse,
  type CommandStep,
  type CommandTrace,
} from '@lucidity/shared';
import { milestones, projects, tasks, and, asc, desc, eq, gte, inArray, isNull, lt, or, sql, type SQL } from '@lucidity/db';
import { db } from '../lib/db.js';
import { FastAiLimitError, meteredDecisionClient } from '../lib/fastAiUsage.js';
import { getCurrentUser } from '../lib/auth.js';
import { consentRequired } from '../lib/aiConsent.js';
import { accessibleProjectIds, taskAccessCondition } from '../lib/authz.js';
import { smartCaptureConfig } from '../smartCapture/config.js';

/** Several questions per call, and two calls in parallel for a split instruction. */
const COMMAND_TIMEOUT_MS = 6_000;
// Each candidate is state Jev reads, about 100 input tokens apiece, and Jev's hosts turn large
// requests away under load: 50 screen rows failed its first attempt every time, 20 never did.
const MAX_TASKS = 25;
const MAX_PROJECTS = 20;
const MAX_MILESTONES = 10;
/** A phone shows eight to ten rows; "here" and "the first one" never reach further down. */
const MAX_SCREEN_ITEMS = 15;
const STOPWORDS = new Set(('the and for from with this that these those one ones thing things task tasks item items ' +
  'add create make mark move open show complete done finish reopen start set due date today tomorrow yesterday ' +
  'project projects milestone milestones inbox please into onto about what which when where have has had was ' +
  'were are all any its it’s there here first second third last next just added').split(' '));

type TaskRow = typeof tasks.$inferSelect;
type ListPlan = Extract<CommandPlan, { kind: 'list' }>;

function keywords(text: string): string[] {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return [...new Set(words.filter((w) => !STOPWORDS.has(w)))].slice(0, 8);
}
function overlap(words: string[], title: string): number {
  const lower = title.toLowerCase();
  return words.filter((w) => lower.includes(w)).length;
}
/** A due date with a time reads with its time; midnight in the person's zone is a date-only deadline. */
function hasTime(task: Pick<TaskRow, 'dueDate' | 'dueDatePrecision'>, timeZone: string): boolean {
  if (task.dueDatePrecision) return task.dueDatePrecision === 'time';
  if (!task.dueDate) return false;
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(task.dueDate);
  return clock !== '00:00';
}
const dueLabel = (at: Date | null, withTime: boolean, timeZone: string, now: string) =>
  at ? friendlyDate(at, timeZone, now, withTime) : null;
function spokenList(titles: string[]): string {
  const shown = titles.slice(0, 5).map((t) => `“${t}”`);
  const more = titles.length - shown.length;
  if (more > 0) return `${shown.join(', ')} and ${more} more`;
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0] ?? '';
}

/**
 * The rows and the reply for a list question. Whether Jev or the phone read the question, it is
 * fetched and worded here, so the same words get the same answer.
 */
async function answerList(
  plan: ListPlan,
  asked: { userId: string; access: SQL | undefined; text: string; capturedAt: string; timeZone: string },
): Promise<{ step: CommandStep; reply: string }> {
  const { userId, access, text, capturedAt, timeZone } = asked;
  const today = localDays(capturedAt, timeZone);
  const open = sql`${tasks.status} <> 'completed'`;
  const root = isNull(tasks.parentTaskId);
  const dueIn = (offset: number, span: number) => {
    const d = localDays(capturedAt, timeZone, offset, span);
    return and(gte(tasks.dueDate, new Date(d.start)), lt(tasks.dueDate, new Date(d.end)));
  };
  // `counted` finishes "You have 20 tasks ..." for "how many" questions; recent has no count to give.
  const scopes: Record<ListScope, { title: string; empty: string; counted?: string; where: SQL | undefined; order?: SQL }> = {
    today: { title: 'Due today', empty: 'Nothing is due today.', counted: 'due today or overdue', where: and(open, lt(tasks.dueDate, new Date(today.end))) },
    tomorrow: { title: 'Due tomorrow', empty: 'Nothing is due tomorrow.', counted: 'due tomorrow', where: and(open, dueIn(1, 1)) },
    week: { title: 'Due this week', empty: 'Nothing is due in the next seven days.', counted: 'due in the next seven days', where: and(open, dueIn(0, 7)) },
    overdue: { title: 'Overdue', empty: 'Nothing is overdue.', counted: 'overdue', where: and(open, lt(tasks.dueDate, new Date(today.start))) },
    inbox: { title: 'Inbox', empty: 'Your Inbox is empty.', counted: 'open in your Inbox', where: and(open, isNull(tasks.projectId), eq(tasks.userId, userId)) },
    project: { title: plan.projectName ?? 'Project', empty: `Nothing is open in ${plan.projectName}.`, counted: `open in ${plan.projectName}`, where: and(open, plan.projectId ? eq(tasks.projectId, plan.projectId) : sql`false`) },
    recent: { title: 'Added recently', empty: 'You haven’t added anything yet.', where: undefined, order: desc(tasks.createdAt) },
    done_today: { title: 'Done today', empty: 'Nothing is done yet today.', counted: 'done today', where: and(gte(tasks.completedAt, new Date(today.start)), lt(tasks.completedAt, new Date(today.end))), order: desc(tasks.completedAt) },
  };
  const scope = scopes[plan.scope];
  const where = and(access, root, scope.where);
  // "How many tasks are in my inbox?" was answered with five names and "15 more" on
  // 2026-09-25. A count question gets the count first, from the whole set rather than the page.
  const counting = /\bhow many\b|\bcount\b|\bnumber of\b/i.test(text) && scope.counted;
  const [rows, [{ total } = { total: 0 }]] = await Promise.all([
    db.select().from(tasks).where(where).orderBy(scope.order ?? sql`${tasks.dueDate} ASC NULLS LAST`).limit(plan.scope === 'recent' ? 5 : 20),
    counting ? db.select({ total: sql<number>`count(*)::int` }).from(tasks).where(where) : Promise.resolve([{ total: 0 }]),
  ]);
  const list = rows.map((t) => ({ id: t.id, title: t.title, due: dueLabel(t.dueDate, hasTime(t, timeZone), timeZone, capturedAt) }));
  const titles = list.map((t) => t.title);
  const reply = !list.length ? scope.empty
    : counting ? `${total === 1 ? 'One task' : `${total} tasks`} ${scope.counted}: ${spokenList(titles.slice(0, 3))}${total > 3 ? ` and ${total - 3} more` : ''}.`
    : `${scope.title}: ${spokenList(titles)}.`;
  return { step: { kind: 'list', title: scope.title, tasks: list }, reply };
}

export function createCommandRouter(options: { client?: DecisionClient } = {}) {
  const router = new Hono();
  let shared: { key: string; client: JevDecisionClient } | undefined;
  const clientFor = (apiKey: string): DecisionClient => {
    if (options.client) return options.client;
    if (shared?.key !== apiKey) shared = { key: apiKey, client: new JevDecisionClient({ apiKey, timeoutMs: COMMAND_TIMEOUT_MS }) };
    return shared.client;
  };

  router.post('/', async (c) => {
    const requestStart = Date.now();
    const user = await getCurrentUser(c);
    const parsed = CommandRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
    const input = parsed.data;

    const config = smartCaptureConfig();
    if (!config.enabled && !options.client) return c.json({ error: 'Fast AI is switched off right now.' }, 503);
    // Every query here is a round trip to the database, so none waits on another it doesn't need:
    // one after another, gathering took 2.3 of the 3.5 seconds "open projects" took from a laptop.
    const [grant, readable, writable] = await Promise.all([
      db.execute(sql`SELECT 1 FROM feature_grants g WHERE capture_grant_matches(g.id, ${user.id}::uuid, NULL) LIMIT 1`),
      accessibleProjectIds(user.id, 'read'),
      accessibleProjectIds(user.id, 'write'),
    ]);
    if (!(grant as unknown as { rows: unknown[] }).rows.length)
      return c.json(await consentRequired(user.id, 'Allow AI features in Settings to use Fast AI.')
        ?? { error: 'Fast AI isn’t available on this account.' }, 403);
    // Commands share the service-wide daily provider cap with smart capture.
    const dailyLimit = config.enabled ? config.dailyLimit : 2_147_483_647;

    const { timeZone, capturedAt } = input;
    const access = taskAccessCondition(user.id, readable);
    const asked = { userId: user.id, access, text: input.text, capturedAt, timeZone };
    // The phone already read which list is wanted: no candidates to gather, no model call and
    // nothing counted against the daily cap.
    if (input.list) {
      const answer = await answerList({ kind: 'list', scope: input.list, projectId: null, projectName: null }, asked);
      return c.json({ ...answer, rest: [], elapsedMs: Date.now() - requestStart } satisfies CommandResponse);
    }
    const words = keywords(input.text);
    const screenItems = (input.screen?.items ?? []).slice(0, MAX_SCREEN_ITEMS);
    const position = (kind: string, id: string) => {
      const i = screenItems.filter((it) => it.kind === kind).findIndex((it) => it.id === id);
      return i >= 0 ? i + 1 : null;
    };

    // Everything the instruction could be about, most specific first: what's on screen, what the
    // last steps touched, what shares its words, the days it names, then recent and due work.
    const byIds = (ids: string[]) => ids.length
      ? db.select().from(tasks).where(and(access, inArray(tasks.id, ids))) : Promise.resolve([] as TaskRow[]);
    const days = referencedDays(input.text, capturedAt, timeZone);
    const inDays = (column: typeof tasks.createdAt | typeof tasks.completedAt | typeof tasks.dueDate) =>
      or(...days.map((d) => and(gte(column, new Date(d.start)), lt(column, new Date(d.end)))));
    const today = localDays(capturedAt, timeZone);
    const writableIds = new Set(writable);
    const [onScreen, recent, matched, dated, added, finished, due, readableProjects, milestoneRows] = await Promise.all([
      byIds(screenItems.filter((it) => it.kind === 'task').map((it) => it.id)),
      byIds(input.recentTaskIds ?? []),
      words.length
        ? db.select().from(tasks).where(and(access, or(...words.map((w) => sql`${tasks.title} ILIKE ${`%${w}%`}`))))
          .orderBy(desc(tasks.createdAt)).limit(200)
        : Promise.resolve([] as TaskRow[]),
      days.length
        ? db.select().from(tasks).where(and(access, or(inDays(tasks.createdAt), inDays(tasks.completedAt), inDays(tasks.dueDate))))
          .orderBy(desc(tasks.createdAt)).limit(15)
        : Promise.resolve([] as TaskRow[]),
      db.select().from(tasks).where(and(access, isNull(tasks.parentTaskId))).orderBy(desc(tasks.createdAt)).limit(8),
      db.select().from(tasks).where(and(access, eq(tasks.status, 'completed'))).orderBy(sql`${tasks.completedAt} DESC NULLS LAST`).limit(5),
      db.select().from(tasks).where(and(access, isNull(tasks.parentTaskId), sql`${tasks.status} <> 'completed'`,
        lt(tasks.dueDate, new Date(today.end)))).orderBy(asc(tasks.dueDate)).limit(10),
      readable.length
        ? db.select({ id: projects.id, name: projects.name, isArchived: projects.isArchived, key: projects.key }).from(projects)
          .where(inArray(projects.id, readable))
        : Promise.resolve([]),
      readable.length
        ? db.select({ id: milestones.id, name: milestones.name }).from(milestones).where(inArray(milestones.projectId, readable))
        : Promise.resolve([]),
    ]);
    const bestMatches = matched
      .map((t) => ({ t, score: overlap(words, t.title) * 2 + (t.status === 'completed' ? 0 : 1) }))
      .sort((a, b) => b.score - a.score).slice(0, 20).map((x) => x.t);
    const recentOrder = input.recentTaskIds ?? [];
    const candidates = new Map<string, TaskRow>();
    for (const t of [
      ...onScreen.sort((a, b) => (position('task', a.id) ?? 0) - (position('task', b.id) ?? 0)),
      ...recent, ...bestMatches, ...dated, ...added, ...finished, ...due,
    ]) if (candidates.size < MAX_TASKS && !candidates.has(t.id)) candidates.set(t.id, t);

    const projectRows = readableProjects
      .filter((p) => writableIds.has(p.id) && !p.isArchived && p.key !== 'PROC')
      .map((p) => ({ id: p.id, name: p.name }));
    const projectRank = (p: { id: string; name: string }) => (position('project', p.id) ? 100 - position('project', p.id)! : 0) + overlap(words, p.name) * 10;
    const projectOptions = projectRows.sort((a, b) => projectRank(b) - projectRank(a) || a.name.localeCompare(b.name)).slice(0, MAX_PROJECTS);
    const names = new Map(readableProjects.map((p) => [p.id, p.name]));
    const milestoneRank = (m: { id: string; name: string }) => (position('milestone', m.id) ? 100 - position('milestone', m.id)! : 0) + overlap(words, m.name) * 10;
    const milestoneOptions = milestoneRows.sort((a, b) => milestoneRank(b) - milestoneRank(a)).slice(0, MAX_MILESTONES);

    const label = (at: Date | null, withTime: boolean) => dueLabel(at, withTime, timeZone, capturedAt);
    const taskOptions: CommandCandidateTask[] = [...candidates.values()].map((t) => ({
      id: t.id,
      title: t.title,
      project: t.projectId ? names.get(t.projectId) ?? null : null,
      done: t.status === 'completed',
      due: label(t.dueDate, hasTime(t, timeZone)),
      added: label(t.createdAt, true) ?? 'unknown',
      completed: label(t.completedAt, true),
      onScreen: position('task', t.id),
      lastUsed: recentOrder.includes(t.id) ? recentOrder.indexOf(t.id) + 1 : null,
    }));

    const gatherMs = Date.now() - requestStart;
    const started = Date.now();
    // The gateway answers a quick burst of requests with 503 or 429, and a multi-step instruction
    // is exactly that. Nothing ran and a command changes nothing on the server, so retrying twice
    // with a short backoff is safe here, where the capture worker's retries are not.
    let attempts = 0;
    const base = meteredDecisionClient(clientFor(config.enabled ? config.apiKey : 'test'), {
      userId: user.id, source: 'command', dailyLimit, onStart: () => { attempts++; },
    });
    const client: DecisionClient = {
      async evaluate(request) {
        for (const pause of [600, 1500]) {
          const result = await base.evaluate(request);
          if (result.ok || (result.reason !== 'unavailable' && result.reason !== 'rate_limit')) return result;
          await new Promise((r) => setTimeout(r, options.client ? 0 : pause));
        }
        return base.evaluate(request);
      },
    };
    let interpretation: Awaited<ReturnType<typeof interpretCommand>>;
    try { interpretation = await interpretCommand(client, {
      text: input.text,
      capturedAt,
      timeZone,
      screen: input.screen ? { name: input.screen.name, ...(input.screen.title ? { title: input.screen.title } : {}) } : null,
      destinations: COMMAND_DESTINATIONS,
      tasks: taskOptions,
      projects: projectOptions.map((p) => ({ ...p, onScreen: position('project', p.id) })),
      milestones: milestoneOptions.map((m) => ({ ...m, onScreen: position('milestone', m.id) })),
      allowSplit: !input.single,
    }, c.req.raw.signal); } catch (error) {
      if (error instanceof FastAiLimitError) return c.json({ error: error.message, code: error.code }, error.status);
      throw error;
    }
    const { plan, rest, results } = interpretation;
    if (process.env.JEV_COMMAND_DEBUG === 'true')
      console.log('Jev command', `gather=${gatherMs}ms jev=${Date.now() - started}ms calls=${results.length} attempts=${attempts}`, JSON.stringify(input.text), JSON.stringify(results.map((r) => r.ok
        ? Object.fromEntries(Object.entries(r.answers).map(([k, a]) => [k, 'choice' in a ? `${a.choice}@${a.confidence?.toFixed(2)}` : a]))
        : r.reason)));
    // What Jev made of it, for the phone to record with the instruction: the same answers
    // JEV_COMMAND_DEBUG prints, so a review never has to reproduce a turn to see them.
    const trace: CommandTrace = {
      calls: results.map((r) => r.ok
        ? Object.fromEntries(Object.entries(r.answers).map(([k, a]) => [k, 'choice' in a ? `${a.choice}@${(a.confidence ?? 0).toFixed(2)}` : String(a)]))
        : r.reason),
      attempts,
      gatherMs,
      jevMs: Date.now() - started,
    };
    const failure = results.find((r) => !r.ok);
    if (failure && !failure.ok && results.every((r) => !r.ok)) {
      console.error(`Jev command failed: ${failure.reason}${failure.status ? ` (${failure.status})` : ''}.`);
      return c.json({ error: failure.reason === 'timeout' ? 'That took too long. Try again.' : 'Fast AI is unavailable right now. Try again in a moment.' }, 503);
    }

    const response = await respond(plan, rest);
    const checked = CommandStepSchema.safeParse(response.step);
    if (!checked.success) {
      console.error('Jev command produced an invalid step.', checked.error.issues[0]?.message);
      return c.json({ step: { kind: 'unclear' }, reply: replyFor({ kind: 'unclear' }, COMMAND_DESTINATIONS), rest: [], elapsedMs: Date.now() - started, trace } satisfies CommandResponse);
    }
    return c.json({ ...response, step: checked.data, elapsedMs: Date.now() - started, trace } satisfies CommandResponse);

    async function respond(plan: CommandPlan, rest: string[]): Promise<Omit<CommandResponse, 'elapsedMs'>> {
      const recurringReminder = plan.kind === 'remind_recurring'
        || plan.kind === 'clarify' && plan.options.some((option) => option.step.kind === 'remind_recurring');
      if (recurringReminder && !input.supportsRecurringReminders) {
        return { step: { kind: 'unclear' }, reply: 'Update Lucidity to set repeating reminders with Fast AI.', rest: [] };
      }
      // Jev sees milestones by name only; a task can only join one in its own project, as in the sheet.
      if (plan.kind === 'set_milestone' && plan.milestoneId) {
        const [[milestone], [task]] = await Promise.all([
          db.select({ projectId: milestones.projectId }).from(milestones).where(eq(milestones.id, plan.milestoneId)),
          db.select({ projectId: tasks.projectId }).from(tasks).where(and(access, eq(tasks.id, plan.task.id))),
        ]);
        if (!milestone || !task || milestone.projectId !== task.projectId)
          return { step: { kind: 'unclear' }, reply: `${plan.milestoneName} is in a different project from “${plan.task.title}”.`, rest };
      }
      if (plan.kind !== 'list') return { step: plan as CommandStep, reply: replyFor(plan, COMMAND_DESTINATIONS), rest };
      return { ...(await answerList(plan, asked)), rest };
    }
  });

  return router;
}
