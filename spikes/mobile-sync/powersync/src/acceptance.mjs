import assert from 'node:assert/strict';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { performance } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { openClient, until, drained, insert, tokenFor } from './client.mjs';
import { createFixtures, fixtureId } from '../../fixtures.mjs';
const contract = JSON.parse(await readFile('../acceptance.json', 'utf8'));
const fixture = createFixtures();
const owner = fixture.accounts.owner,
  collaborator = fixture.accounts.collaborator,
  outsider = fixture.accounts.outsider;
const project = fixture.projects[0].id;
const suffix = Date.now().toString(36);
const clients = [];
const results = Object.fromEntries(
  contract.cases.map((c) => [
    c.id,
    {
      status: 'untested',
      platform: 'Node 24 / macOS SQLite',
      command: 'npm test',
      reason: 'Not run',
    },
  ]),
);
results['native-ios'] = {
  status: 'blocked',
  platform: 'iOS',
  reason:
    'Native CI build and simulator launch pending. Node results do not establish native compatibility.',
};
results['native-android'] = {
  status: 'blocked',
  platform: 'Android',
  reason:
    'Native CI build and emulator launch pending. Node results do not establish native compatibility.',
};
const evidence = {
  'offline-restart':
    'A subprocess committed an offline task, was SIGKILLed, then reopened the same SQLite file with task and queue intact.',
  'offline-unvisited-project':
    'The auto-subscribed project was queried for the first time offline and contained all 500 fixture tasks. No mobile screen was involved.',
  'reconnect-crud':
    'Offline insert/edit/completion, delete, and explicit restore reached PostgreSQL and the second SDK client. Restore is custom metadata handled by the pilot API.',
  'lost-acknowledgment':
    'The API destroyed the socket after committing effect+receipt; queue remained, retry produced one row and original receipt.',
  'dependent-creation':
    'Project, parent, and child in one local transaction arrived in queue order and passed server FK checks.',
  'newer-local-edit':
    'A 700ms delayed upload response did not replace a newer local edit; the observer received the newer edit.',
  'concurrent-fields':
    'SDK column patches preserved one device title and the other device priority.',
  'same-field-conflict':
    'The last server-accepted title patch won on both clients. This policy belongs to the pilot API; device clocks are not consulted.',
  'delete-edit-conflict':
    'Delete won; the rejected title patch was archived in the custom local-only rejected table and removed from the sending queue.',
  'external-writer':
    'An API-style parent due-date patch and its recursive child cascade replicated to both clients. This did not call the shipped Hono API.',
  'recurring-occurrence':
    'Custom captured-occurrence metadata and atomic operation receipts prevented a retry advancing a second day; stale occurrence was rejected. Daily recurrence only.',
  'expired-auth':
    'An expired signed upload JWT returned401, retaining readable local edits and their queue; a fresh JWT resumed sending. Clerk was not involved.',
  'account-isolation':
    'Separately instantiated account-keyed SQLite files plus per-account sync rules hid owner data/queue from an outsider. Mobile sign-out with in-flight work remains untested.',
  'permission-revoked':
    'Deleting membership while collaborator was offline rejected its saved edit, archived intent, and removed synchronized rows after reconnect.',
  'permanent-rejection':
    'An empty-title edit was durably archived before completing its queue transaction; an unrelated valid edit synchronized.',
  'disk-failure':
    'SQLite max_page_count produced SQLITE_FULL on a1MiB insert; the failed row was absent and the previously saved queue survived. Physical device disk exhaustion remains untested.',
  'schema-upgrade':
    'Added schema column preserved pending edits. A real pending old-version upload returned426 without queue loss; old-schema title patch preserved the newer notes column.',
};
const measurements = {};
const sql = new pg.Client({
  connectionString:
    process.env.PILOT_DATABASE_URL ??
    'postgresql://sync_pilot@127.0.0.1:55085/pilot_powersync',
});
await sql.connect();
async function open(name, account = owner, options) {
  const c = await openClient(`${suffix}-${name}`, account, options);
  clients.push(c);
  return c;
}
async function row(client, id) {
  return client.db.getOptional('SELECT * FROM tasks WHERE id=?', [id]);
}
async function seen(client, id, field, value) {
  await until(
    async () => (await row(client, id))?.[field] === value,
    `${id} ${field}=${value}`,
  );
}
async function check(id, fn) {
  try {
    await fn();
    results[id] = {
      status: 'passed',
      platform: 'Node 24 / macOS SQLite + real PowerSync service',
      command: 'npm test',
      reason: 'Assertions passed; mobile acceptance still requires native run',
    };
    console.log('PASS', id);
  } catch (error) {
    results[id] = {
      status: 'failed',
      platform: 'Node 24 / macOS SQLite + real PowerSync service',
      command: 'npm test',
      reason: error.stack,
    };
    console.error('FAIL', id, error.message);
  }
}
async function request(operations, extra = {}) {
  const r = await fetch('http://127.0.0.1:55083/write', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${await tokenFor(owner)}`,
    },
    body: JSON.stringify({ operations, ...extra }),
  });
  return { response: r, body: await r.json() };
}
let a, b;
try {
  a = await open('a');
  b = await open('b');
  const started = performance.now();
  await Promise.all([a.connect(), b.connect()]);
  await until(
    async () => (await a.db.get('SELECT count(*) n FROM tasks')).n >= 1000,
    'fixture A',
  );
  await until(
    async () => (await b.db.get('SELECT count(*) n FROM tasks')).n >= 1000,
    'fixture B',
  );
  measurements.initialSyncMs = performance.now() - started;
  await a.db.disconnect();
  const readStart = performance.now();
  assert((await a.db.getAll('SELECT * FROM tasks')).length >= 1000);
  measurements.warmLocalReadMs = performance.now() - readStart;
  await check('offline-unvisited-project', async () => {
    assert.equal(
      (
        await a.db.get('SELECT count(*) n FROM tasks WHERE project_id=?', [
          fixture.projects[1].id,
        ])
      ).n,
      500,
    );
  });
  await check('offline-restart', async () => {
    await a.close();
    const id = randomUUID();
    const child = fork(
      new URL('./crash-child.mjs', import.meta.url),
      [a.name, owner, id, project],
      { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] },
    );
    await Promise.race([
      once(child, 'message'),
      new Promise((_, reject) =>
        setTimeout(() => reject(Error('Child persistence timeout')), 10000),
      ),
    ]);
    child.kill('SIGKILL');
    await once(child, 'exit');
    const cold = performance.now();
    a = await openClient(a.name, owner);
    clients.push(a);
    assert.equal((await row(a, id)).title, 'Saved before SIGKILL');
    assert(await a.db.getCrudBatch());
    measurements.coldLocalReadMs = performance.now() - cold;
  });
  await a.connect();
  await drained(a);
  await check('reconnect-crud', async () => {
    await a.db.disconnect();
    const id = randomUUID();
    const at = performance.now();
    await insert(a.db, 'tasks', {
      id,
      owner_id: owner,
      project_id: project,
      title: 'Offline create',
      status: 'pending',
      priority: 500,
    });
    measurements.localWriteMs = performance.now() - at;
    await a.db.execute(
      "UPDATE tasks SET title='Offline edited',status='completed' WHERE id=?",
      [id],
    );
    const t = performance.now();
    await a.connect();
    await drained(a);
    await seen(b, id, 'status', 'completed');
    measurements.reconnectMs = performance.now() - t;
    const snapshot = await row(a, id);
    await a.db.disconnect();
    await a.db.execute('DELETE FROM tasks WHERE id=?', [id]);
    await a.connect();
    await drained(a);
    await until(async () => !(await row(b, id)), 'deleted on B');
    await a.db.disconnect();
    await insert(a.db, 'tasks', {
      ...snapshot,
      _metadata: JSON.stringify({ restore: true }),
    });
    await a.connect();
    await drained(a);
    await seen(b, id, 'title', 'Offline edited');
  });
  await check('lost-acknowledgment', async () => {
    await a.db.disconnect();
    const id = randomUUID();
    await insert(a.db, 'tasks', {
      id,
      owner_id: owner,
      project_id: project,
      title: 'Lost acknowledgment',
      status: 'pending',
      priority: 500,
    });
    a.connector.dropNext = true;
    await assert.rejects(a.connector.uploadData(a.db));
    assert(await a.db.getCrudBatch());
    assert.equal(
      (await sql.query('SELECT count(*) n FROM tasks WHERE id=$1', [id]))
        .rows[0].n,
      '1',
    );
    await a.connector.uploadData(a.db);
    assert.equal(
      (await sql.query('SELECT count(*) n FROM tasks WHERE id=$1', [id]))
        .rows[0].n,
      '1',
    );
    await a.connect();
    await seen(b, id, 'title', 'Lost acknowledgment');
  });
  await check('dependent-creation', async () => {
    await a.db.disconnect();
    const p = randomUUID(),
      parent = randomUUID(),
      child = randomUUID();
    await a.db.writeTransaction(async (tx) => {
      await insert(tx, 'projects', {
        id: p,
        owner_id: owner,
        title: 'Offline project',
      });
      await insert(tx, 'tasks', {
        id: parent,
        owner_id: owner,
        project_id: p,
        title: 'Parent',
        status: 'pending',
        priority: 500,
      });
      await insert(tx, 'tasks', {
        id: child,
        owner_id: owner,
        project_id: p,
        parent_task_id: parent,
        title: 'Child',
        status: 'pending',
        priority: 500,
      });
    });
    await a.connect();
    await drained(a);
    await seen(b, child, 'parent_task_id', parent);
  });
  await check('newer-local-edit', async () => {
    const id = fixtureId(1010);
    await a.db.disconnect();
    await a.db.execute('UPDATE tasks SET title=? WHERE id=?', [
      'First delayed',
      id,
    ]);
    a.connector.delayNext = 700;
    const send = a.connector.uploadData(a.db);
    await until(
      async () =>
        (await sql.query('SELECT title FROM tasks WHERE id=$1', [id])).rows[0]
          .title === 'First delayed',
      'server committed',
    );
    await a.db.execute('UPDATE tasks SET title=? WHERE id=?', [
      'Newer local',
      id,
    ]);
    await send;
    assert.equal((await row(a, id)).title, 'Newer local');
    await a.connect();
    await drained(a);
    await seen(b, id, 'title', 'Newer local');
  });
  await check('concurrent-fields', async () => {
    const id = fixtureId(1011);
    await a.db.disconnect();
    await b.db.disconnect();
    await a.db.execute('UPDATE tasks SET title=? WHERE id=?', ['A title', id]);
    await b.db.execute('UPDATE tasks SET priority=? WHERE id=?', [123, id]);
    await a.connect();
    await drained(a);
    await b.connect();
    await drained(b);
    await seen(a, id, 'priority', 123);
    await seen(b, id, 'title', 'A title');
  });
  await check('same-field-conflict', async () => {
    const id = fixtureId(1012);
    await a.db.disconnect();
    await b.db.disconnect();
    await a.db.execute('UPDATE tasks SET title=? WHERE id=?', [
      'A accepted first',
      id,
    ]);
    await b.db.execute('UPDATE tasks SET title=? WHERE id=?', [
      'B accepted last',
      id,
    ]);
    await a.connect();
    await drained(a);
    await b.connect();
    await drained(b);
    await seen(a, id, 'title', 'B accepted last');
    await seen(b, id, 'title', 'B accepted last');
  });
  await check('delete-edit-conflict', async () => {
    const id = fixtureId(1013);
    await a.db.disconnect();
    await b.db.disconnect();
    await a.db.execute('DELETE FROM tasks WHERE id=?', [id]);
    await b.db.execute('UPDATE tasks SET title=? WHERE id=?', [
      'Recover this edited title',
      id,
    ]);
    await a.connect();
    await drained(a);
    await b.connect();
    await drained(b);
    await until(async () => !(await row(b, id)), 'deleted edit reconciled');
    const rejected = await b.db.getAll('SELECT * FROM rejected');
    assert(
      rejected.some(
        (r) =>
          JSON.parse(r.payload).data?.title === 'Recover this edited title',
      ),
    );
  });
  await check('external-writer', async () => {
    const id = fixtureId(1000);
    const { body } = await request([
      {
        operationId: randomUUID(),
        table: 'tasks',
        id,
        op: 'PATCH',
        data: { due_date: '2026-10-21' },
      },
    ]);
    assert(body.results[0].accepted);
    await seen(a, id, 'due_date', '2026-10-21');
    await seen(b, fixtureId(1001), 'due_date', '2026-10-21');
  });
  await check('recurring-occurrence', async () => {
    const id = fixtureId(1002);
    await a.db.disconnect();
    const task = await row(a, id);
    await a.db.execute(
      "UPDATE tasks SET status='completed',_metadata=? WHERE id=?",
      [JSON.stringify({ occurrenceId: task.occurrence_id }), id],
    );
    a.connector.dropNext = true;
    await assert.rejects(a.connector.uploadData(a.db));
    await a.connector.uploadData(a.db);
    await a.connect();
    await drained(a);
    await seen(b, id, 'due_date', '2026-10-06');
    const { body } = await request([
      {
        operationId: randomUUID(),
        table: 'tasks',
        id,
        op: 'PATCH',
        data: { status: 'completed' },
        metadata: { occurrenceId: task.occurrence_id },
      },
    ]);
    assert.equal(body.results[0].accepted, false);
    assert.equal(
      (await sql.query('SELECT due_date FROM tasks WHERE id=$1', [id])).rows[0]
        .due_date,
      '2026-10-06',
    );
  });
  await check('expired-auth', async () => {
    await a.db.disconnect();
    const id = fixtureId(1014);
    await a.db.execute('UPDATE tasks SET title=? WHERE id=?', [
      'Pending sign-in',
      id,
    ]);
    a.connector.expired = true;
    await assert.rejects(a.connector.uploadData(a.db), /401/);
    assert(await a.db.getCrudBatch());
    assert.equal((await row(a, id)).title, 'Pending sign-in');
    a.connector.expired = false;
    await a.connect();
    await drained(a);
    await seen(b, id, 'title', 'Pending sign-in');
  });
  await check('account-isolation', async () => {
    await a.db.disconnect();
    const id = fixtureId(1015);
    await a.db.execute('UPDATE tasks SET title=? WHERE id=?', [
      'Owner pending',
      id,
    ]);
    const stranger = await open('outsider', outsider);
    await stranger.connect();
    await stranger.db.waitForFirstSync();
    assert.equal((await stranger.db.get('SELECT count(*) n FROM tasks')).n, 0);
    assert.equal(await stranger.db.getCrudBatch(), null);
    assert(await a.db.getCrudBatch());
    await stranger.close();
    await a.connect();
    await drained(a);
    await seen(b, id, 'title', 'Owner pending');
  });
  await check('permission-revoked', async () => {
    const c = await open('collaborator', collaborator);
    await c.connect();
    await until(
      async () => (await c.db.get('SELECT count(*) n FROM tasks')).n === 500,
      'shared tasks',
    );
    await c.db.disconnect();
    const id = fixtureId(1600);
    await c.db.execute('UPDATE tasks SET title=? WHERE id=?', [
      'Recover revoked edit',
      id,
    ]);
    await sql.query('DELETE FROM memberships WHERE account_id=$1', [
      collaborator,
    ]);
    await c.connect();
    await drained(c);
    await until(
      async () => (await c.db.get('SELECT count(*) n FROM tasks')).n === 0,
      'access removed',
    );
    assert(
      (await c.db.getAll('SELECT * FROM rejected')).some(
        (r) => r.reason === 'Access revoked',
      ),
    );
    await c.close();
  });
  await check('permanent-rejection', async () => {
    await a.db.disconnect();
    await a.db.execute('UPDATE tasks SET title=? WHERE id=?', [
      '',
      fixtureId(1016),
    ]);
    await a.db.execute('UPDATE tasks SET title=? WHERE id=?', [
      'Independent valid edit',
      fixtureId(1017),
    ]);
    await a.connect();
    await drained(a);
    await seen(b, fixtureId(1017), 'title', 'Independent valid edit');
    assert(
      (await a.db.getAll('SELECT * FROM rejected')).some((r) =>
        r.reason.startsWith('Title must'),
      ),
    );
  });
  await check('disk-failure', async () => {
    const full = await open('disk-full');
    await insert(full.db, 'tasks', {
      id: randomUUID(),
      owner_id: owner,
      project_id: project,
      title: 'Previously saved',
      status: 'pending',
      priority: 500,
    });
    const before = (await full.db.getCrudBatch()).crud.length;
    const pages = (await full.db.get('PRAGMA page_count')).page_count;
    await full.db.execute(`PRAGMA max_page_count=${pages}`);
    await assert.rejects(
      insert(full.db, 'tasks', {
        id: randomUUID(),
        owner_id: owner,
        project_id: project,
        title: 'x'.repeat(1024 * 1024),
        status: 'pending',
        priority: 500,
      }),
      /full/i,
    );
    assert.equal((await full.db.getCrudBatch()).crud.length, before);
    assert.equal((await full.db.get('SELECT count(*) n FROM tasks')).n, 1);
    await full.close();
  });
  await check('schema-upgrade', async () => {
    await a.db.disconnect();
    await a.db.execute('UPDATE tasks SET title=? WHERE id=?', [
      'Pending across upgrade',
      fixtureId(1020),
    ]);
    const name = a.name;
    await a.close();
    a = await openClient(name, owner, { upgraded: true });
    clients.push(a);
    assert.equal(
      (await row(a, fixtureId(1020))).title,
      'Pending across upgrade',
    );
    assert(await a.db.getCrudBatch());
    await a.connect();
    await drained(a);
    await seen(b, fixtureId(1020), 'title', 'Pending across upgrade');
    await b.db.disconnect();
    await b.db.execute('UPDATE tasks SET title=? WHERE id=?', [
      'Older client edit',
      fixtureId(1021),
    ]);
    b.connector.version = 0;
    await assert.rejects(b.connector.uploadData(b.db), /426/);
    assert(await b.db.getCrudBatch());
    b.connector.version = 1;
    await a.db.execute('UPDATE tasks SET notes=? WHERE id=?', [
      'New column',
      fixtureId(1021),
    ]);
    await drained(a);
    await b.connect();
    await drained(b);
    await seen(a, fixtureId(1021), 'title', 'Older client edit');
    assert.equal((await row(a, fixtureId(1021))).notes, 'New column');
  });
  measurements.uploadPayloadBytes = clients.reduce(
    (n, c) => n + c.connector.bytes,
    0,
  );
  await a.db.disconnect();
  await a.db.execute('PRAGMA wal_checkpoint(TRUNCATE)');
  measurements.localDatabaseFile = `.runtime/clients/${owner}-${a.name}.sqlite`;
} finally {
  await Promise.allSettled(clients.map((c) => c.close()));
  await sql.end();
  if (measurements.localDatabaseFile)
    measurements.localDatabaseBytes = (
      await stat(measurements.localDatabaseFile)
    ).size;
  delete measurements.localDatabaseFile;
  const output = {
    candidate: 'PowerSync',
    timestamp: new Date().toISOString(),
    versions: {
      node: process.version,
      sdk: '1.1.1',
      common: '2.3.1',
      service: '1.27.0',
      sqliteAdapter: 'better-sqlite3 13.0.3',
    },
    fixtureSize: 1000,
    results,
    measurements,
  };
  await writeFile(
    'results/headless.json',
    JSON.stringify(output, null, 2) + '\n',
  );
  console.log(
    JSON.stringify(
      {
        results: Object.fromEntries(
          Object.entries(results).map(([id, r]) => [id, r.status]),
        ),
        measurements,
      },
      null,
      2,
    ),
  );
}
process.exitCode = Object.values(results).some((r) => r.status === 'failed')
  ? 1
  : 0;
