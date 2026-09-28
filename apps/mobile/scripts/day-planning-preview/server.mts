import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const requireFromMobile = createRequire(new URL('../../package.json', import.meta.url));
const requireFromApi = createRequire(new URL('../../../api/package.json', import.meta.url));
const { serve } = requireFromApi('@hono/node-server');
const url = new URL(process.env.TEST_DATABASE_URL ?? '');
if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !url.pathname.endsWith('_day_plan_preview'))
  throw new Error('Set TEST_DATABASE_URL to a local database ending in _day_plan_preview. This fixture resets it.');
const { setTestEnv, resetDatabase, as, ALICE } = await import('../../../api/src/test/harness.js');
setTestEnv();
const { db } = await import('../../../api/src/lib/db.js');
const { sql } = await import('../../../../packages/db/dist/index.js');
await resetDatabase(db as any);
const { createApp } = await import('../../../api/src/app.js');
const { uuidv7 } = requireFromApi('uuidv7');
const { app } = createApp();
app.post('/__preview/think', async (c) => {
  if (interpretationUnavailable) return c.json({ error: 'Speech review is unavailable right now. Your words are kept; you can add tasks manually.' }, 503);
  const { text, context } = await c.req.json();
  if (interpretationDelayMs) await new Promise((resolve) => setTimeout(resolve, interpretationDelayMs));
  if (context.phase === 'match') return c.json({ matches: context.actions.map((action: any, actionIndex: number) => ({
    actionIndex, taskId: context.candidates.find((group: any) => group.actionIndex === actionIndex)?.tasks.find((task: any) =>
      action.taskNumber && task.taskNumber === action.taskNumber)?.id ?? null, question: null,
  })) });
  const { planningClauses } = await import('../../../../packages/decisions/dist/index.js');
  return c.json({ actions: planningClauses(text).map((words: string, i: number) => ({
    words, title: words.replace(/^(?:I need to |I want to |Then )/i, '').replace(/^./, (letter: string) => letter.toUpperCase()),
    projectId: /Lucidity.*37/i.test(words) ? context.projects.find((project: any) => project.name === 'Lucidity')?.id ?? null : null,
    taskNumber: /Lucidity.*37/i.test(words) ? 37 : null, focus: i === 0,
  })), questions: [] });
});
app.get('/__preview/font/:weight', (c) => {
 const fonts = {regular:'400Regular/DMSans_400Regular.ttf', medium:'500Medium/DMSans_500Medium.ttf', semibold:'600SemiBold/DMSans_600SemiBold.ttf', bold:'700Bold/DMSans_700Bold.ttf', extrabold:'800ExtraBold/DMSans_800ExtraBold.ttf'};
 const font = fonts[c.req.param('weight')]; if (!font) return c.notFound();
 return new Response(readFileSync(requireFromMobile.resolve('@expo-google-fonts/dm-sans/' + font)), {headers:{'Content-Type':'font/ttf'}});
});
let offline = false;
let interpretationUnavailable = false;
let interpretationDelayMs = 0;
app.post('/__preview/clear-plan', async (c) => {
  await db.execute(sql`DELETE FROM day_plans WHERE user_id = ${ALICE.id}`);
  offline = false;
  interpretationUnavailable = false;
  return c.json({ cleared: true });
});
app.post('/__preview/network/:state', (c) => { offline = c.req.param('state') === 'offline'; return c.json({ offline }); });
app.post('/__preview/interpretation/:state', (c) => {
  interpretationUnavailable = c.req.param('state') === 'unavailable';
  interpretationDelayMs = c.req.param('state') === 'slow' ? 12_000 : 0;
  return c.json({ interpretationUnavailable });
});
const alice = as(app, ALICE);
const project = (await alice('POST', '/api/projects', { name: 'Lucidity', key: 'LUC' })).body;
await db.execute(sql`UPDATE projects SET next_task_number = 37 WHERE id = ${project.id}`);
await alice('POST', '/api/tasks', { title: 'Time blocking', projectId: project.id, dueDate: '2026-10-10T00:00:00Z' });
await alice('POST', '/api/tasks', { title: 'Review Jaquar changes' });
await db.execute(sql`INSERT INTO feature_grants(id, user_id, feature, source, monthly_limit, reason) VALUES (${uuidv7()}, ${ALICE.id}, 'smart_capture', 'complimentary', 100, 'native UI fixture')`);
serve({ fetch: (request) => offline && new URL(request.url).pathname.startsWith('/api/day-plans')
  ? new Response(JSON.stringify({error:'Preview API is offline.'}), {status:503, headers:{'Content-Type':'application/json'}})
  : interpretationUnavailable && new URL(request.url).pathname === '/api/day-plans/interpret'
    ? new Response(JSON.stringify({error:'Speech review is unavailable right now. Your words are kept; you can add tasks manually.'}), {status:503, headers:{'Content-Type':'application/json'}})
    : app.fetch(request), port: 3121, hostname: '127.0.0.1' });
console.log('Synthetic planning API on 127.0.0.1:3121');
