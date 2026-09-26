import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB } from '../test/harness.js';

describe(
  'comment provider attribution',
  { skip: !hasDb && 'set TEST_DATABASE_URL' },
  () => {
    let alice: ReturnType<typeof as>;
    let bob: ReturnType<typeof as>;
    let path: string;

    beforeEach(async () => {
      setTestEnv();
      const { createApp } = await import('../app.js');
      const { db } = await import('../lib/db.js');
      await resetDatabase(db as unknown as { execute: (q: string) => Promise<unknown> });
      const { app } = createApp();
      alice = as(app, ALICE);
      bob = as(app, BOB);
      const task = await alice('POST', '/api/tasks', { title: 'Provider attribution' });
      assert.equal(task.status, 201);
      path = `/api/tasks/${task.body.id}/comments`;
    });

    test('Claude and Codex survive creation, listing and content edits with the real author', async () => {
      for (const agentProvider of ['claude', 'codex']) {
        const created = await alice('POST', path, {
          content: 'Reviewed',
          source: 'claude',
          agentProvider,
          agentModel: 'Example model',
          agentClient: 'Conductor',
        });
        assert.equal(created.status, 201);
        assert.equal(created.body.agentProvider, agentProvider);
        assert.equal(created.body.agentModel, 'Example model');
        assert.equal(created.body.agentClient, 'Conductor');
        assert.equal(created.body.authorKind, 'agent');
        assert.equal(created.body.userId, ALICE.id);
        assert.equal(created.body.authorHandle, 'alice');
        const edited = await alice('PATCH', `${path}/${created.body.id}`, {
          content: 'Updated',
          agentProvider: 'other',
          agentModel: 'Forged edit',
          agentClient: 'Forged edit',
        });
        assert.equal(edited.status, 200);
        assert.equal(edited.body.agentProvider, agentProvider);
        assert.equal(edited.body.agentModel, 'Example model');
        assert.equal(edited.body.agentClient, 'Conductor');
      }
      const listed = await alice('GET', path);
      assert.equal(listed.status, 200);
      assert.ok(listed.body.every((c: { agentModel: string; agentClient: string }) =>
        c.agentModel === 'Example model' && c.agentClient === 'Conductor'));
      assert.deepEqual(
        listed.body.map((c: { agentProvider: string }) => c.agentProvider),
        ['claude', 'codex'],
      );
      assert.equal((await bob('GET', path)).status, 404);
      assert.equal(
        (
          await bob('POST', path, {
            content: 'Forged',
            source: 'claude',
            agentProvider: 'codex',
          })
        ).status,
        403,
      );
    });

    test('legacy agent comments stay unknown and human comments ignore provider claims', async () => {
      const legacy = await alice('POST', path, {
        content: 'Legacy agent',
        source: 'claude',
      });
      assert.equal(legacy.status, 201);
      assert.equal(legacy.body.authorKind, 'agent');
      assert.equal(legacy.body.agentProvider, null);
      assert.equal(legacy.body.agentModel, null);
      assert.equal(legacy.body.agentClient, null);
      const human = await alice('POST', path, {
        content: 'Human',
        agentProvider: 'codex',
        agentModel: 'Ignored model',
        agentClient: 'Ignored host',
      });
      assert.equal(human.status, 201);
      assert.equal(human.body.authorKind, 'human');
      assert.equal(human.body.source, 'user');
      assert.equal(human.body.agentProvider, null);
      assert.equal(human.body.agentModel, null);
      assert.equal(human.body.agentClient, null);
    });

    test('invalid provider claims are rejected without writing a comment', async () => {
      assert.equal(
        (
          await alice('POST', path, {
            content: 'Invalid',
            source: 'claude',
            agentProvider: 'unknown',
          })
        ).status,
        400,
      );
      assert.deepEqual((await alice('GET', path)).body, []);
    });

    test('oversized model and client claims are rejected', async () => {
      for (const field of ['agentModel', 'agentClient']) {
        const result = await alice('POST', path, {
          content: 'Invalid', source: 'claude', [field]: 'x'.repeat(101),
        });
        assert.equal(result.status, 400);
      }
      assert.deepEqual((await alice('GET', path)).body, []);
    });
  },
);
