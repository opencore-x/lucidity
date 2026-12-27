import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import { automationApprovalContent, type AutomationJob } from '@lucidity/shared';
import { automationJobRows, readWebhookRows } from './automations.js';
import { postAutomationGrant } from './automationApproval.js';

test('desktop automation rows keep attention visible and omit system maintenance', () => {
  const date = '2026-12-03T12:00:00Z';
  const job: AutomationJob = {
    id: 'daily', kind: 'agent', name: 'Daily briefing', enabled: true,
    schedule: { frequency: 'daily', time: '08:30', dayOfWeek: 1, everyHours: 4, timezone: 'Asia/Kolkata' },
    catchUp: 'skip', nextRunAt: null, createdAt: date, updatedAt: date,
  };
  const rows = automationJobRows({
    jobs: [job, { ...job, id: 'manual', enabled: false, schedule: { ...job.schedule, frequency: 'manual' } },
      { ...job, id: 'builtin:prune', kind: 'builtin' }],
    runs: [], pendingRuns: [{ id: 'previous', jobName: job.name, jobId: job.id, status: 'failed', startedAt: date }],
    scheduledWork: true, connections: { figma: false, pinterest: false },
  });
  assert.deepEqual(rows.map(row => [row.id, row.status]), [['daily', 'Failed'], ['manual', 'Manual']]);
});

test('hosted rows use the signed-in account and discard fields the overlay does not need', async () => {
  let session = { accountId: 'first', credential: 'fixture-key' };
  const row = { id: '01900000-0000-7000-8000-000000000001', name: 'Signup alerts', enabled: false,
    eventType: 'user.created', hasSecret: true, push: true, verifiedAt: null, lastDeliveryAt: null };
  const load = (request: typeof fetch) => readWebhookRows('https://api.example.test', () => session, request);
  const result = await load(async (url, options) => {
    assert.equal(String(url), 'https://api.example.test/api/webhook-automations');
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer fixture-key');
    assert.equal(options?.redirect, 'error');
    return Response.json([{ ...row, endpointPath: '/unused', secret: 'fixture-test-secret' }]);
  });
  assert.deepEqual(result, [row]);
  await assert.rejects(load(async () => {
    session = { accountId: 'second', credential: 'second-fixture-key' };
    return Response.json([row]);
  }), /Account changed/);
});

test('the app approves the hash of exactly what it showed', async () => {
  const shown = {
    jobId: 'job', brief: 'Check the internet', sources: [], enable: true,
    plan: { data: ['connection'] },
  };
  let sent: unknown;
  const grant = await postAutomationGrant('https://api.example.test', () => ({ credential: 'fixture-key' }), shown,
    async (url, options) => {
      assert.equal(String(url), 'https://api.example.test/api/automation-approvals');
      sent = JSON.parse(String(options?.body));
      return Response.json({ ok: true });
    });
  const expected = createHash('sha256')
    .update(automationApprovalContent({ brief: shown.brief, sources: [] }, shown.plan)).digest('hex');
  assert.deepEqual(sent, { jobId: 'job', hash: expected });
  assert.deepEqual(grant, { jobId: 'job', hash: expected, enable: true });
  await assert.rejects(postAutomationGrant('https://api.example.test', () => ({ credential: 'fixture-key' }), shown,
    async () => new Response('', { status: 404 })), /newer version/);
  await assert.rejects(postAutomationGrant('https://api.example.test', () => ({ credential: undefined }), shown), /Sign in/);
});

test('a plan shows in the row as waiting or finished', () => {
  const date = '2026-12-26T12:00:00Z';
  const job: AutomationJob = {
    id: 'net', kind: 'agent', name: 'Internet', enabled: false,
    schedule: { frequency: 'daily', time: '22:00', dayOfWeek: 1, everyHours: 4, timezone: 'Asia/Kolkata' },
    catchUp: 'skip', nextRunAt: null, createdAt: date, updatedAt: date, plan: { data: ['connection'] },
  };
  const rows = automationJobRows({
    jobs: [{ ...job, planState: { hash: 'a'.repeat(64), needsApproval: true } },
      { ...job, id: 'done', series: { since: date, endedAt: date } }],
    runs: [], pendingRuns: [], scheduledWork: true, connections: { figma: false, pinterest: false },
  });
  assert.deepEqual(rows.map(row => [row.status, row.plan]), [['Needs approval', true], ['Finished', true]]);
});
