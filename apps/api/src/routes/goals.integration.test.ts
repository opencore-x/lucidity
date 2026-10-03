import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import {
  hasDb,
  setTestEnv,
  resetDatabase,
  as,
  ALICE,
  BOB,
} from '../test/harness.js';

describe(
  'personal goals and scoped draft permission',
  { skip: !hasDb && 'set TEST_DATABASE_URL' },
  () => {
    let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>;
    const input = () => ({
      id: uuidv7(),
      revision: 0,
      title: 'Launch Lucidity',
      timeframe: {
        start: '2020-01-01',
        end: '2030-10-31',
        precision: 'custom',
        timeZone: 'Asia/Kolkata',
      },
    });
    async function create(client = alice) {
      const value = input();
      const result = await client('PUT', `/api/goals/${value.id}`, value);
      assert.equal(result.status, 200, JSON.stringify(result.body));
      return result.body;
    }
    async function linked(client = alice) {
      const goal = await create(client);
      const task = (
        await client('POST', '/api/tasks', { title: 'Draft store screenshots' })
      ).body;
      const result = await client('PUT', `/api/goals/${goal.goal.id}/links`, {
        kind: 'task',
        id: task.id,
        source: 'manual',
        reason: 'The next launch step',
        revision: goal.goal.revision,
      });
      assert.equal(result.status, 200, JSON.stringify(result.body));
      return { detail: result.body, task };
    }
    async function proposed() {
      const { detail, task } = await linked();
      const result = await alice(
        'POST',
        `/api/goals/${detail.goal.id}/checks`,
        {
          revision: detail.goal.revision,
          cadence: 'daily',
          summary: 'No new completed work. Screenshot copy is next.',
          help: {
            title: 'Draft screenshot copy',
            instruction: 'Draft five captions for review.',
            references: [{ kind: 'task', id: task.id }],
          },
        },
      );
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.equal(result.body.actions.length, 1, JSON.stringify(result.body));
      return { detail: result.body, action: result.body.actions[0] };
    }
    beforeEach(async () => {
      setTestEnv();
      const { createApp } = await import('../app.js');
      const { db } = await import('../lib/db.js');
      await resetDatabase(
        db as unknown as { execute: (query: string) => Promise<unknown> },
      );
      const app = createApp().app;
      alice = as(app, ALICE);
      bob = as(app, BOB);
    });

    test('creation retries are idempotent, goals are private, and edits reject stale versions', async () => {
      const value = input();
      const attempts = await Promise.all(
        Array.from({ length: 3 }, () =>
          alice('PUT', `/api/goals/${value.id}`, value),
        ),
      );
      assert.ok(
        attempts.every((r) => r.status === 200),
        JSON.stringify(attempts),
      );
      assert.equal((await alice('GET', '/api/goals')).body.goals.length, 1);
      assert.equal((await bob('GET', '/api/goals')).body.goals.length, 0);
      assert.equal(
        (await bob('GET', `/api/goals/${value.id}/context`)).status,
        404,
      );
      assert.equal(
        (
          await alice('PUT', `/api/goals/${value.id}`, {
            ...value,
            revision: 1,
            title: 'Ship in November',
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await alice('PUT', `/api/goals/${value.id}`, {
            ...value,
            revision: 1,
            title: 'Stale edit',
          })
        ).status,
        409,
      );
      assert.equal(
        (
          await alice('PUT', `/api/goals/${value.id}`, {
            ...value,
            revision: 2,
            timeframe: { ...value.timeframe, end: '2026-02-30' },
          })
        ).status,
        400,
      );
      assert.equal(
        (await alice('GET', '/api/goals/not-a-uuid/context')).status,
        400,
      );
    });
    test('AI cannot resurrect a rejected link; a person can explicitly restore it', async () => {
      const { detail, task } = await linked();
      const path = `/api/goals/${detail.goal.id}/links`;
      const ref = {
        kind: 'task',
        id: task.id,
        source: 'manual',
        reason: 'Not related',
        state: 'rejected',
        revision: detail.goal.revision,
      };
      const removed = await alice('PUT', path, ref);
      const ai = await alice('PUT', path, {
        ...ref,
        revision: removed.body.goal.revision,
        source: 'ai',
        state: 'active',
      });
      assert.equal(ai.body.links[0].state, 'rejected');
      const restore = await alice('PUT', path, {
        ...ref,
        revision: ai.body.goal.revision,
        state: 'active',
      });
      assert.equal(restore.body.links[0].state, 'active');
      const secret = (
        await bob('POST', '/api/tasks', { title: 'Private task' })
      ).body;
      assert.equal(
        (
          await alice('PUT', path, {
            ...ref,
            id: secret.id,
            state: 'active',
            revision: restore.body.goal.revision,
          })
        ).status,
        400,
      );
    });
    test('evidence records real completion once and retains the goal timeframe on edits', async () => {
      const { detail, task } = await linked();
      await alice('PATCH', `/api/tasks/${task.id}`, { status: 'completed' });
      const path = `/api/goals/${detail.goal.id}/checks`;
      const body = {
        revision: detail.goal.revision,
        cadence: 'daily',
        summary: 'Screenshot task completed.',
        help: null,
      };
      const responses = await Promise.all([
        alice('POST', path, body),
        alice('POST', path, body),
      ]);
      assert.ok(
        responses.every((r) => r.status === 200),
        JSON.stringify(responses),
      );
      const check = responses[0]!.body.checks[0];
      assert.equal(check.signal, 'moving', JSON.stringify(check));
      assert.equal(
        Date.parse(check.end) - Date.parse(check.start),
        6 * 86_400_000,
        'a daily assessment labels its seven-day evidence window',
      );
      assert.equal(
        check.evidence.filter((e: any) => e.kind === 'task_completed').length,
        1,
      );
      assert.equal(responses[0]!.body.checks.length, 1);
      const edited = await alice('PUT', `/api/goals/${detail.goal.id}`, {
        ...detail.goal,
        timeframe: { ...detail.goal.timeframe, end: '2031-10-31' },
      });
      assert.equal(edited.body.checks[0].timeframe.end, '2030-10-31');
    });
    test('revoked project access redacts historical summaries and blocks draft execution', async () => {
      const project = (
        await alice('POST', '/api/projects', { name: 'Confidential project' })
      ).body;
      await alice('POST', `/api/projects/${project.id}/members`, {
        identifier: '@bob',
        access: 'view',
      });
      const task = (
        await alice('POST', '/api/tasks', {
          title: 'Confidential launch',
          projectId: project.id,
        })
      ).body;
      const goal = await create(bob);
      const linked = await bob('PUT', `/api/goals/${goal.goal.id}/links`, {
        kind: 'task',
        id: task.id,
        revision: 1,
        reason: 'Launch evidence',
      });
      const checked = await bob('POST', `/api/goals/${goal.goal.id}/checks`, {
        revision: linked.body.goal.revision,
        cadence: 'daily',
        summary: 'Confidential launch is waiting.',
        help: {
          title: 'Confidential draft',
          instruction: 'Draft confidential copy',
          references: [{ kind: 'task', id: task.id }],
        },
      });
      assert.equal(checked.status, 200, JSON.stringify(checked.body));
      const { db } = await import('../lib/db.js');
      const { sql } = await import('@lucidity/db');
      await db.execute(
        sql`DELETE FROM project_members WHERE user_id = ${BOB.id} AND project_id = ${project.id}`,
      );
      const result = await bob('GET', '/api/goals');
      assert.ok(
        !JSON.stringify(result.body).includes('Confidential'),
        JSON.stringify(result.body),
      );
      const action = checked.body.actions[0];
      assert.equal(
        (
          await bob(
            'POST',
            `/api/goals/${goal.goal.id}/actions/${action.id}/decision`,
            { decision: 'approve', expectedUpdatedAt: action.updatedAt },
          )
        ).status,
        409,
      );
    });
    test('approval is required, two computers cannot claim twice, cancellation prevents a late result', async () => {
      const { detail, action } = await proposed();
      const base = `/api/goals/${detail.goal.id}/actions/${action.id}`;
      assert.equal(
        (await alice('POST', base + '/claim', { token: uuidv7() })).status,
        409,
      );
      const approval = await alice('POST', base + '/decision', {
        decision: 'approve',
        expectedUpdatedAt: action.updatedAt,
      });
      assert.equal(approval.status, 200, JSON.stringify(approval.body));
      const tokens = [uuidv7(), uuidv7()];
      const claims = await Promise.all(
        tokens.map((token) => alice('POST', base + '/claim', { token })),
      );
      assert.deepEqual(claims.map((r) => r.status).sort(), [200, 409]);
      const winner = claims.findIndex((r) => r.status === 200);
      const running = claims[winner]!.body.action;
      assert.equal(
        (
          await alice('POST', base + '/decision', {
            decision: 'cancel',
            expectedUpdatedAt: running.updatedAt,
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await alice('POST', base + '/finish', {
            token: tokens[winner],
            markdown: '# Too late',
          })
        ).status,
        409,
      );
      assert.equal(
        (await alice('GET', '/api/goals')).body.goals[0].actions[0]
          .resultMarkdown,
        null,
      );
    });
    test('the exact approved draft result is saved once; interrupted work needs fresh approval', async () => {
      const { detail, action } = await proposed();
      const base = `/api/goals/${detail.goal.id}/actions/${action.id}`;
      await alice('POST', base + '/decision', {
        decision: 'approve',
        expectedUpdatedAt: action.updatedAt,
      });
      const token = uuidv7();
      await alice('POST', base + '/claim', { token });
      const { db } = await import('../lib/db.js');
      const { sql } = await import('@lucidity/db');
      await db.execute(
        sql`UPDATE goal_actions SET claimed_at = now() - interval '16 minutes' WHERE id = ${action.id}::uuid`,
      );
      const expired = (await alice('GET', '/api/goals')).body.goals[0]
        .actions[0];
      assert.equal(expired.status, 'failed');
      assert.equal(
        (await alice('POST', base + '/claim', { token })).status,
        409,
      );
      await alice('POST', base + '/decision', {
        decision: 'approve',
        expectedUpdatedAt: expired.updatedAt,
      });
      const newToken = uuidv7();
      await alice('POST', base + '/claim', { token: newToken });
      assert.equal(
        (
          await alice('POST', base + '/finish', {
            token,
            markdown: '# Old claim',
          })
        ).status,
        409,
      );
      const finished = await alice('POST', base + '/finish', {
        token: newToken,
        markdown: '# Five captions\nDraft for review.',
      });
      assert.equal(finished.status, 200, JSON.stringify(finished.body));
      assert.equal(finished.body.actions[0].status, 'completed');
      assert.equal(
        (
          await alice('POST', base + '/finish', {
            token: newToken,
            markdown: '# Five captions\nDraft for review.',
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await alice('POST', base + '/finish', {
            token: newToken,
            markdown: '# Changed result',
          })
        ).status,
        409,
      );
    });
    test('missing sources never become inactivity; paused goals reject checks and pending work', async () => {
      const detail = await create();
      const check = await alice('POST', `/api/goals/${detail.goal.id}/checks`, {
        revision: 1,
        cadence: 'daily',
        summary: 'No progress',
        help: null,
      });
      assert.equal(check.body.checks[0].signal, 'unknown');
      assert.notEqual(check.body.checks[0].summary, 'No progress');
      const paused = await alice('PUT', `/api/goals/${detail.goal.id}`, {
        ...detail.goal,
        status: 'paused',
      });
      assert.equal(paused.status, 200);
      const other = await create();
      await alice('PUT', `/api/goals/${other.goal.id}`, {
        ...other.goal,
        status: 'paused',
      });
      assert.equal(
        (
          await alice('POST', `/api/goals/${other.goal.id}/checks`, {
            revision: 2,
            cadence: 'daily',
            summary: 'No progress',
            help: null,
          })
        ).status,
        409,
      );
    });

    test('reopened tasks do not keep an earlier completion signal', async () => {
      const { detail, task } = await linked();
      await alice('PATCH', `/api/tasks/${task.id}`, { status: 'completed' });
      await alice('PATCH', `/api/tasks/${task.id}`, { status: 'pending' });
      const result = await alice(
        'POST',
        `/api/goals/${detail.goal.id}/checks`,
        {
          revision: detail.goal.revision,
          cadence: 'daily',
          summary: 'The task reopened.',
          help: null,
        },
      );
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.equal(result.body.checks[0].signal, 'quiet');
      assert.ok(
        result.body.checks[0].evidence.some(
          (item: any) => item.kind === 'task_reopened',
        ),
      );
    });
    test('rejected task links also exclude evidence inherited through a project', async () => {
      const detail = await create();
      const project = (
        await alice('POST', '/api/projects', { name: 'Lucidity' })
      ).body;
      const task = (
        await alice('POST', '/api/tasks', {
          title: 'Unrelated work',
          projectId: project.id,
        })
      ).body;
      const linked = await alice('PUT', `/api/goals/${detail.goal.id}/links`, {
        revision: 1,
        kind: 'project',
        id: project.id,
        reason: 'Launch project',
      });
      const rejected = await alice(
        'PUT',
        `/api/goals/${detail.goal.id}/links`,
        {
          revision: linked.body.goal.revision,
          kind: 'task',
          id: task.id,
          reason: 'Not this task',
          state: 'rejected',
        },
      );
      await alice('PATCH', `/api/tasks/${task.id}`, { status: 'completed' });
      const context = await alice(
        'GET',
        `/api/goals/${detail.goal.id}/context`,
      );
      assert.equal(context.body.evidence.length, 0);
      assert.equal(rejected.status, 200);
    });
    test('private-note draft results accept only an opaque vault reference', async () => {
      const detail = await create();
      const noteId = uuidv7();
      const linked = await alice('PUT', `/api/goals/${detail.goal.id}/links`, {
        revision: 1,
        kind: 'note',
        id: noteId,
        reason: 'A private name must not be stored',
      });
      assert.ok(!JSON.stringify(linked.body).includes('private name'));
      const checked = await alice(
        'POST',
        `/api/goals/${detail.goal.id}/checks`,
        {
          revision: linked.body.goal.revision,
          cadence: 'daily',
          summary: 'Related context is ready.',
          notesAvailable: true,
          help: {
            title: 'Draft copy',
            instruction: 'Draft five captions from the linked note.',
            references: [{ kind: 'note', id: noteId }],
          },
        },
      );
      assert.equal(checked.status, 200, JSON.stringify(checked.body));
      const action = checked.body.actions[0];
      const base = `/api/goals/${detail.goal.id}/actions/${action.id}`;
      await alice('POST', base + '/decision', {
        decision: 'approve',
        expectedUpdatedAt: action.updatedAt,
      });
      const token = uuidv7();
      assert.equal(
        (await alice('POST', base + '/claim', { token })).status,
        200,
      );
      assert.equal(
        (
          await alice('POST', base + '/finish', {
            token,
            markdown: 'Private note output',
          })
        ).status,
        400,
      );
      const finished = await alice('POST', base + '/finish', {
        token,
        noteId: action.id,
      });
      assert.equal(finished.status, 200, JSON.stringify(finished.body));
      assert.equal(finished.body.actions[0].resultMarkdown, null);
      assert.equal(finished.body.actions[0].resultNoteId, action.id);
    });
  },
);
