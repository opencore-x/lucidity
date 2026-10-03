import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const mobileRequire = createRequire(new URL('../../package.json', import.meta.url));
const apiRequire = createRequire(new URL('../../../api/package.json', import.meta.url));
const { serve } = apiRequire('@hono/node-server');
const url = new URL(process.env.TEST_DATABASE_URL ?? '');
if (!['127.0.0.1', 'localhost'].includes(url.hostname) || !url.pathname.endsWith('_goals_preview'))
  throw new Error(
    'Use a disposable local database ending in _goals_preview. This fixture resets it.'
  );
const { setTestEnv, resetDatabase, as, ALICE } = await import('../../../api/src/test/harness.js');
setTestEnv();
const { db } = await import('../../../api/src/lib/db.js');
const { sql } = await import('../../../../packages/db/dist/index.js');
await resetDatabase(db as any);
const { createApp } = await import('../../../api/src/app.js');
const alice = as(createApp().app, ALICE);
const id = '01900000-0000-7000-8000-000000000071';
const today = new Date().toISOString().slice(0, 10);
const start = today.slice(0, 8) + '01';
const end = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0))
  .toISOString()
  .slice(0, 10);
const created = await alice('PUT', `/api/goals/${id}`, {
  id,
  revision: 0,
  title: 'Launch Lucidity\nin October.',
  timeframe: { start, end, precision: 'month', timeZone: 'UTC' },
});
if (created.status !== 200) throw new Error(JSON.stringify(created.body));
const task = (await alice('POST', '/api/tasks', { title: 'Fix sign-in' })).body;
await alice('PUT', `/api/goals/${id}/links`, {
  revision: 1,
  kind: 'task',
  id: task.id,
  reason: 'Part of the launch',
  source: 'ai',
});
await alice('PATCH', `/api/tasks/${task.id}`, { status: 'completed' });
await alice('POST', `/api/goals/${id}/checks`, {
  revision: 2,
  cadence: 'daily',
  summary: 'Sign-in is fixed. Store screenshots are next.',
  help: null,
});
const { app } = createApp();
app.get('/__preview/font/:weight', (c) => {
  const fonts: Record<string, string> = {
    regular: '400Regular/DMSans_400Regular.ttf',
    medium: '500Medium/DMSans_500Medium.ttf',
    semibold: '600SemiBold/DMSans_600SemiBold.ttf',
    bold: '700Bold/DMSans_700Bold.ttf',
    extrabold: '800ExtraBold/DMSans_800ExtraBold.ttf',
  };
  const font = fonts[c.req.param('weight')];
  if (!font) return c.notFound();
  return new Response(readFileSync(mobileRequire.resolve('@expo-google-fonts/dm-sans/' + font)), {
    headers: { 'Content-Type': 'font/ttf' },
  });
});
app.post('/__preview/propose', async (c) => {
  await db.execute(sql`INSERT INTO goal_actions (id, goal_id, key, title, instruction, "references") VALUES (
    '01900000-0000-7000-8000-000000000074', ${id}::uuid, 'fixture:help', 'Draft the screenshot copy.',
    'Read the linked launch task and draft five screenshot captions for review.', ${JSON.stringify([{ kind: 'task', id: task.id }])}::jsonb) ON CONFLICT DO NOTHING`);
  return c.json({ ok: true });
});
serve({ fetch: app.fetch, port: 3127, hostname: '127.0.0.1' });
console.log('Synthetic Goals API on 127.0.0.1:3127');
