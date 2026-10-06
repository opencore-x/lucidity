import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { uuidv7 } from 'uuidv7';
import { taskSyncRequest } from '@lucidity/shared';
import {
  hasDb,
  setTestEnv,
  resetDatabase,
  as,
  ALICE,
  BOB,
  CAROL,
  USERS,
} from '../test/harness.js';

describe(
  'transactional task download permissions',
  { skip: !hasDb && 'set TEST_DATABASE_URL' },
  () => {
    let app: ReturnType<typeof import('../app.js').createApp>['app'];
    let db: typeof import('../lib/db.js').db;
    let alice: ReturnType<typeof as>;
    beforeEach(async () => {
      setTestEnv();
      db = (await import('../lib/db.js')).db;
      await resetDatabase(
        db as unknown as { execute: (q: string) => Promise<unknown> },
      );
      app = (await import('../app.js')).createApp().app;
      alice = as(app, ALICE);
    });
    const matchesApi = async () => {
      for (const user of USERS) {
        const request = as(app, user);
        const live = (await request('GET', '/api/tasks?limit=100')).body.tasks;
        const trash = (await request('GET', '/api/tasks/trash?limit=100')).body
          .tasks;
        const expected = [...live, ...trash].map((row: any) => row.id).sort();
        const actual = (
          await db.execute(
            `SELECT id FROM task_sync_tasks WHERE audience ? '${user.id}' ORDER BY id`,
          )
        ).rows.map((row) => row.id);
        assert.deepEqual(actual, expected, `${user.name} task audience`);
        const projects = (await request('GET', '/api/projects')).body
          .map((row: any) => ({ id: row.id, access: row.userAccess }))
          .sort((a: any, b: any) => a.id.localeCompare(b.id));
        const grants = (
          await db.execute(
            `SELECT project_id AS id, user_access AS access FROM task_sync_project_access WHERE user_id = '${user.id}' ORDER BY project_id`,
          )
        ).rows;
        assert.deepEqual(grants, projects, `${user.name} project access`);
      }
    };
    test('ownership, membership, org roles, suspension and link-only public access match API enumeration', async () => {
      const org = uuidv7(),
        member = uuidv7();
      await db.execute(`INSERT INTO organizations(id,name,handle,created_by,invite_token) VALUES ('${org}','Org','syncorg','${ALICE.id}','syncorg');
      INSERT INTO organization_members(id,organization_id,user_id,role) VALUES ('${uuidv7()}','${org}','${ALICE.id}','owner'), ('${member}','${org}','${BOB.id}','member')`);
      const project = (
        await alice('POST', '/api/projects', {
          name: 'Org tasks',
          organizationId: org,
        })
      ).body.id;
      await alice('POST', '/api/tasks', { title: 'Org', projectId: project });
      await alice('POST', '/api/tasks', { title: 'Inbox' });
      await alice('PATCH', `/api/projects/${project}/visibility`, {
        visibility: 'public',
      });
      await matchesApi();
      await db.execute(
        `UPDATE organization_members SET suspended_at=now() WHERE id='${member}'`,
      );
      await matchesApi();
      await alice('POST', `/api/projects/${project}/members`, {
        identifier: '@bob',
        access: 'view',
      });
      await matchesApi();
      await db.execute(
        `UPDATE organization_members SET suspended_at=NULL, role='admin' WHERE id='${member}'`,
      );
      await matchesApi();
      await db.execute(
        `UPDATE organization_members SET role='guest' WHERE id='${member}'`,
      );
      await matchesApi();
    });
    test('private request ancestors, reassignment, subtree moves, privacy changes and direct writers stay scoped', async () => {
      const org = uuidv7();
      await db.execute(`INSERT INTO organizations(id,name,handle,created_by,invite_token) VALUES ('${org}','Org','requestorg','${ALICE.id}','requestorg');
      INSERT INTO organization_members(id,organization_id,user_id,role) VALUES ('${uuidv7()}','${org}','${ALICE.id}','owner'), ('${uuidv7()}','${org}','${BOB.id}','member')`);
      const project = (
        await alice('POST', '/api/projects', {
          name: 'Private requests',
          organizationId: org,
        })
      ).body.id;
      const parent = (
        await alice('POST', '/api/tasks', {
          title: 'Request',
          projectId: project,
        })
      ).body.id;
      const child = (
        await alice('POST', '/api/tasks', {
          title: 'Child',
          projectId: project,
          parentTaskId: parent,
        })
      ).body.id;
      await alice('POST', '/api/tasks', {
        title: 'Grandchild',
        projectId: project,
        parentTaskId: child,
      });
      await db.execute(
        `INSERT INTO requests(id,task_id,organization_id,is_private) VALUES ('${uuidv7()}','${parent}','${org}',true)`,
      );
      await matchesApi();
      await db.execute(
        `UPDATE tasks SET assignee_id='${BOB.id}' WHERE id='${parent}'`,
      );
      await matchesApi();
      await db.execute(
        `UPDATE tasks SET assignee_id=NULL WHERE id='${parent}'; UPDATE tasks SET parent_task_id=NULL WHERE id='${child}'`,
      );
      await matchesApi();
      await db.execute(
        `UPDATE tasks SET parent_task_id='${parent}' WHERE id='${child}'; UPDATE requests SET is_private=false WHERE task_id='${parent}'`,
      );
      await matchesApi();
      await db.execute(
        `UPDATE tasks SET title='External writer' WHERE id='${child}'`,
      );
      assert.equal(
        (
          await db.execute(
            `SELECT payload->>'title' AS title FROM task_sync_tasks WHERE id='${child}'`,
          )
        ).rows[0]?.title,
        'External writer',
      );
    });
    test('a waiting permission refresh cannot overwrite a concurrently committed task payload', async () => {
      const { withDatabaseTransaction } = await import('./db.js');
      const project = (await alice('POST', '/api/projects', { name: 'Race' }))
        .body.id;
      await alice('POST', `/api/projects/${project}/members`, {
        identifier: '@bob',
        access: 'edit',
      });
      const task = (
        await alice('POST', '/api/tasks', {
          title: 'Before',
          projectId: project,
        })
      ).body.id;
      let enter!: () => void, release!: () => void;
      const entered = new Promise<void>((resolve) => {
        enter = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const writer = withDatabaseTransaction(async () => {
        await db.execute(
          `UPDATE tasks SET title='In flight' WHERE id='${task}'`,
        );
        enter();
        await gate;
        await db.execute(
          `UPDATE tasks SET title='Latest committed' WHERE id='${task}'`,
        );
      });
      await entered;
      let revokePid = 0;
      const revoke = withDatabaseTransaction(async () => {
        revokePid = Number(
          (await db.execute('SELECT pg_backend_pid() AS pid')).rows[0]?.pid,
        );
        await db.execute(
          `DELETE FROM project_members WHERE project_id='${project}' AND user_id='${BOB.id}'`,
        );
      });
      try {
        const deadline = Date.now() + 5000;
        let waiting = false;
        while (Date.now() < deadline) {
          const rows = revokePid
            ? (
                await db.execute(
                  `SELECT 1 FROM pg_locks WHERE pid=${revokePid} AND NOT granted`,
                )
              ).rows
            : [];
          if (rows.length) {
            waiting = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        assert.equal(
          waiting,
          true,
          'revocation waits for the in-flight writer',
        );
      } finally {
        release();
      }
      await writer;
      await revoke;
      const row = (
        await db.execute(
          `SELECT payload->>'title' AS title, audience FROM task_sync_tasks WHERE id='${task}'`,
        )
      ).rows[0];
      assert.deepEqual(row, {
        title: 'Latest committed',
        audience: [ALICE.id],
      });
    });

    test('support writes waiting behind revocation cannot restore the previous audience', async () => {
      const { withDatabaseTransaction } = await import('./db.js');
      const project = (
        await alice('POST', '/api/projects', { name: 'Support race' })
      ).body.id;
      await alice('POST', `/api/projects/${project}/members`, {
        identifier: '@bob',
        access: 'edit',
      });
      const milestone = (
        await alice('POST', '/api/milestones', {
          name: 'Milestone',
          projectId: project,
        })
      ).body.id;
      const task = (
        await alice('POST', '/api/tasks', {
          title: 'Recurring',
          projectId: project,
          recurringFrequency: 'daily',
          dueDate: '2026-10-06T00:00:00Z',
          recurrenceAnchor: '2026-10-06',
          recurrenceTimeZone: 'UTC',
        })
      ).body;
      let enter!: () => void, release!: () => void;
      const entered = new Promise<void>((resolve) => {
        enter = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const revoke = withDatabaseTransaction(async () => {
        await db.execute(
          `DELETE FROM project_members WHERE project_id='${project}' AND user_id='${BOB.id}'`,
        );
        enter();
        await gate;
      });
      await entered;
      const pids: number[] = [];
      const write = (query: string) =>
        withDatabaseTransaction(async () => {
          pids.push(
            Number(
              (await db.execute('SELECT pg_backend_pid() AS pid')).rows[0]?.pid,
            ),
          );
          await db.execute(query);
        });
      const writers = [
        write(`UPDATE milestones SET name='Updated' WHERE id='${milestone}'`),
        write(
          `UPDATE task_occurrences SET state='completed' WHERE id='${task.currentOccurrenceId}'`,
        ),
      ];
      try {
        const deadline = Date.now() + 5000;
        let waiting = 0;
        while (Date.now() < deadline) {
          waiting =
            pids.length === 2
              ? (
                  await db.execute(
                    `SELECT DISTINCT pid FROM pg_locks WHERE pid IN (${pids.join(',')}) AND NOT granted`,
                  )
                ).rows.length
              : 0;
          if (waiting === 2) break;
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        assert.equal(waiting, 2, 'both support writers wait for revocation');
      } finally {
        release();
      }
      await revoke;
      await Promise.all(writers);
      for (const [table, id] of [
        ['task_sync_milestones', milestone],
        ['task_sync_occurrences', task.currentOccurrenceId],
      ]) {
        assert.deepEqual(
          (await db.execute(`SELECT audience FROM ${table} WHERE id='${id}'`))
            .rows[0]?.audience,
          [ALICE.id],
        );
      }
    });

    test('uploads take the projection barrier before locking a task row', async () => {
      const { withDatabaseTransaction } = await import('./db.js');
      const task = (await alice('POST', '/api/tasks', { title: 'Lock order' }))
        .body.id;
      let enter!: () => void,
        advance!: () => void,
        finish!: () => void,
        wrote!: () => void;
      const entered = new Promise<void>((resolve) => {
        enter = resolve;
      });
      const advanceGate = new Promise<void>((resolve) => {
        advance = resolve;
      });
      const finishGate = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const written = new Promise<void>((resolve) => {
        wrote = resolve;
      });
      const writer = withDatabaseTransaction(async () => {
        await db.execute('SELECT pg_advisory_xact_lock_shared(721439811123)');
        enter();
        await advanceGate;
        await db.execute(
          `UPDATE tasks SET title='Before trash' WHERE id='${task}'`,
        );
        wrote();
        await finishGate;
      });
      await entered;
      const { path, ...request } = taskSyncRequest({
        version: 1,
        operationId: uuidv7(),
        action: { kind: 'trash', taskId: task },
      });
      const upload = app.request(path, {
        ...request,
        headers: { ...request.headers, Authorization: `Bearer ${ALICE.key}` },
      });
      try {
        const deadline = Date.now() + 5000;
        let waiting = false;
        while (Date.now() < deadline) {
          waiting =
            (
              await db.execute(
                "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND mode='ExclusiveLock' AND NOT granted",
              )
            ).rows.length > 0;
          if (waiting) break;
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        assert.equal(waiting, true);
        advance();
        assert.equal(
          await Promise.race([
            written.then(() => true),
            new Promise((resolve) => setTimeout(() => resolve(false), 500)),
          ]),
          true,
          'the waiting upload must not hold the task row',
        );
      } finally {
        advance();
        finish();
      }
      await writer;
      assert.equal((await upload).status, 200);
    });

    test('domain SQL writers enter the barrier before taking task row locks', async () => {
      const { withDatabaseTransaction } = await import('./db.js');
      for (const operation of ['maintain', 'occurrence', 'trash']) {
        const task = (
          await alice('POST', '/api/tasks', {
            title: operation,
            recurringFrequency: 'daily',
            dueDate: '2026-10-06T00:00:00Z',
            recurrenceAnchor: '2026-10-06',
            recurrenceTimeZone: 'UTC',
          })
        ).body;
        let enter!: () => void, advance!: () => void;
        const entered = new Promise<void>((resolve) => {
          enter = resolve;
        });
        const gate = new Promise<void>((resolve) => {
          advance = resolve;
        });
        const blocker = withDatabaseTransaction(async () => {
          await db.execute('SELECT pg_advisory_xact_lock(721439811123)');
          enter();
          await gate;
          await db.execute("SET LOCAL lock_timeout='500ms'");
          // The domain call must still be outside this row, waiting on our barrier.
          await db.execute(
            `UPDATE tasks SET title='Lock order verified' WHERE id='${task.id}'`,
          );
        });
        // Observe rejections immediately, even if the wait-loop assertion fails.
        const blockerResult = blocker.then(
          () => null,
          (error) => error as Error,
        );
        await entered;
        let pid = 0;
        const query =
          operation === 'maintain'
            ? `SELECT maintain_task_occurrences('${task.id}')`
            : operation === 'occurrence'
              ? `SELECT update_task_occurrence('${task.id}', '${task.currentOccurrenceId}', 'completed', NULL)`
              : `SELECT trash_task('${task.id}', '${ALICE.id}', '${uuidv7()}')`;
        const writer = withDatabaseTransaction(async () => {
          pid = Number(
            (await db.execute('SELECT pg_backend_pid() AS pid')).rows[0]?.pid,
          );
          await db.execute(query);
        });
        const writerResult = writer.then(
          () => null,
          (error) => error as Error,
        );
        try {
          const deadline = Date.now() + 5000;
          let waiting = false;
          while (Date.now() < deadline) {
            waiting =
              !!pid &&
              (
                await db.execute(
                  `SELECT 1 FROM pg_locks WHERE pid=${pid} AND locktype='advisory' AND NOT granted`,
                )
              ).rows.length > 0;
            if (waiting) break;
            await new Promise((resolve) => setTimeout(resolve, 5));
          }
          assert.equal(waiting, true, `${operation} must wait for the barrier`);
        } finally {
          advance();
        }
        assert.equal(
          await blockerResult,
          null,
          `${operation} took a task lock before the barrier`,
        );
        assert.equal(await writerResult, null);
      }
    });

    test('account deletion waits for collaborator content before its ownership check', async () => {
      const { withDatabaseTransaction } = await import('./db.js');
      await db.execute(
        `UPDATE users SET clerk_id='clerk_alice' WHERE id='${ALICE.id}'`,
      );
      const project = (
        await alice('POST', '/api/projects', { name: 'Shared content' })
      ).body.id;
      const task = (
        await alice('POST', '/api/tasks', {
          title: 'Preserved',
          projectId: project,
        })
      ).body.id;
      let enter!: () => void, release!: () => void;
      const entered = new Promise<void>((resolve) => {
        enter = resolve;
      });
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const writer = withDatabaseTransaction(async () => {
        await db.execute(
          `INSERT INTO comments(id, task_id, user_id, content) VALUES ('${uuidv7()}', '${task}', '${BOB.id}', 'Keep my work')`,
        );
        enter();
        await gate;
      });
      await entered;
      let pid = 0;
      const deletion = withDatabaseTransaction(async () => {
        pid = Number(
          (await db.execute('SELECT pg_backend_pid() AS pid')).rows[0]?.pid,
        );
        await db.execute(
          `SELECT delete_lucidity_account('${ALICE.id}', '${ALICE.email}')`,
        );
      }).then(
        () => null,
        (error) => error as { cause?: { code?: string } },
      );
      try {
        const deadline = Date.now() + 5000;
        let waiting = false;
        while (Date.now() < deadline) {
          waiting =
            !!pid &&
            (
              await db.execute(
                `SELECT 1 FROM pg_locks WHERE pid=${pid} AND locktype='advisory' AND NOT granted`,
              )
            ).rows.length > 0;
          if (waiting) break;
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        assert.equal(waiting, true);
      } finally {
        release();
      }
      await writer;
      assert.equal((await deletion)?.cause?.code, 'P0442');
      assert.equal(
        (await db.execute(`SELECT id FROM tasks WHERE id='${task}'`)).rows
          .length,
        1,
      );
      assert.equal(
        (
          await db.execute(
            `SELECT content FROM comments WHERE task_id='${task}'`,
          )
        ).rows[0]?.content,
        'Keep my work',
      );
    });

    test('recurrence trigger projections use the final stored task and updated assignee display', async () => {
      const task = (
        await alice('POST', '/api/tasks', {
          title: 'Repeat',
          dueDate: '2020-01-01',
          recurringFrequency: 'daily',
          assigneeId: ALICE.id,
        })
      ).body;
      await alice('PATCH', `/api/tasks/${task.id}`, { dueDate: '2020-02-01' });
      await db.execute(
        `UPDATE users SET name='Alice renamed' WHERE id='${ALICE.id}'`,
      );
      const row = (
        await db.execute(
          `SELECT s.payload, to_jsonb(t) AS source FROM task_sync_tasks s JOIN tasks t ON t.id=s.id WHERE t.id='${task.id}'`,
        )
      ).rows[0] as any;
      assert.deepEqual(row.payload, {
        ...row.source,
        assignee: {
          id: ALICE.id,
          name: 'Alice renamed',
          handle: 'alice',
          avatarUrl: null,
        },
      });
    });
    test('Trash hides from view members, revocation removes child records and rollbacks restore audiences', async () => {
      const project = (
        await alice('POST', '/api/projects', { name: 'Trash access' })
      ).body.id;
      await alice('POST', `/api/projects/${project}/members`, {
        identifier: '@bob',
        access: 'view',
      });
      const task = (
        await alice('POST', '/api/tasks', {
          title: 'Repeat',
          projectId: project,
          dueDate: '2030-01-01',
          recurringFrequency: 'daily',
        })
      ).body;
      await alice('POST', '/api/milestones', {
        projectId: project,
        name: 'Milestone',
      });
      await matchesApi();
      await alice('DELETE', `/api/tasks/${task.id}`);
      await matchesApi();
      const occurrenceViewers = (
        await db.execute(
          `SELECT audience FROM task_sync_occurrences WHERE task_id='${task.id}' LIMIT 1`,
        )
      ).rows[0]?.audience;
      assert.deepEqual(occurrenceViewers, [ALICE.id]);
      await db.execute(
        `BEGIN; DELETE FROM project_members WHERE project_id='${project}' AND user_id='${BOB.id}'; ROLLBACK;`,
      );
      await matchesApi();
      await alice('DELETE', `/api/projects/${project}/members/${BOB.id}`);
      assert.deepEqual(
        (
          await db.execute(
            `SELECT audience FROM task_sync_milestones WHERE project_id='${project}'`,
          )
        ).rows[0]?.audience,
        [ALICE.id],
      );
      await matchesApi();
    });
  },
);
