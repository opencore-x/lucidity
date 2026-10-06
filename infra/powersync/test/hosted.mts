/** Explicitly isolated Neon/HTTPS rehearsal. Does not reset a database or read .env. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createHash, randomBytes, createPublicKey, verify } from 'node:crypto';
import { mkdir, readFile, writeFile, chmod } from 'node:fs/promises';
import { Resolver, lookup } from 'node:dns/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import {
  taskSyncSchema,
  taskColumns,
  projectColumns,
  milestoneColumns,
  occurrenceColumns,
} from '../../../apps/mobile/lib/local-sync/task-schema';
import { saveTaskAction } from '../../../apps/mobile/lib/local-sync/task-store';
import { taskConnector } from '../../../apps/mobile/lib/local-sync/task-connector';
import { saveLocalProjectCapture } from '../../../apps/mobile/lib/local-sync/project-capture';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const requireMobile = createRequire(join(repo, 'apps/mobile/package.json'));
const requireDb = createRequire(join(repo, 'packages/db/package.json'));
const { PowerSyncDatabase, LogLevels } = requireMobile('@powersync/node');
const { uuidv7 } = requireMobile('uuidv7');
const { literalProjectPlan } = requireMobile('@lucidity/shared');
const { Client } = requireDb('pg');
const api = 'https://api-sync-staging.lucidity.my';
const sync = 'https://sync-staging.lucidity.my';
const source = new URL(
  (await readFile(process.env.STAGING_DATABASE_URL_FILE!, 'utf8')).trim(),
);
assert.equal(
  source.hostname,
  'ep-wandering-block-azsl7dqj.c-3.ap-southeast-1.aws.neon.tech',
);
assert.equal(source.pathname, '/lucidity_sync_staging');
assert.equal(source.username, 'lucidity_staging_owner');
const runtime = resolve(process.env.STAGING_TEST_DIRECTORY!);
assert.ok(runtime.startsWith(join(repo, '.context/digitalocean-sync/')));
await mkdir(runtime, { recursive: true, mode: 0o700 });
// A newly created endpoint can be negatively cached by the Mac resolver. Resolve
// only its address elsewhere; preserve the exact TLS hostname and validation.
let address;
try {
  address = (await lookup(source.hostname)).address;
} catch {
  const resolver = new Resolver();
  resolver.setServers(['1.1.1.1']);
  address = (await resolver.resolve4(source.hostname))[0];
}
const pg = new Client({
  host: address,
  port: 5432,
  user: source.username,
  password: decodeURIComponent(source.password),
  database: source.pathname.slice(1),
  ssl: { rejectUnauthorized: true, servername: source.hostname },
  connectionTimeoutMillis: 15000,
});
const fixtures = ['owner', 'member', 'outsider'].map((name) => ({
  name,
  id: uuidv7(),
  handle: `stg_${randomBytes(7).toString('hex')}`,
  key: `luc_${randomBytes(32).toString('hex')}`,
}));
const [owner, member, outsider] = fixtures;
const clients = new Set<any>();
let sdkErrors = 0;
const receipt: any = {
  startedAt: new Date().toISOString(),
  api,
  sync,
  project: 'bold-block-88564894',
  source: '43fbef7f',
  groups: [],
  timings: {},
  authentication:
    'Random synthetic API keys in isolated staging; real API-issued RS256 JWTs and HTTPS JWKS. No native Clerk sign-in claim.',
};
const passed = (name: string) => {
  receipt.groups.push(name);
  console.log(`PASS ${name}`);
};
async function until(
  check: () => Promise<boolean>,
  name: string,
  timeout = 90000,
) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out: ${name}`);
}
async function request(
  user: any,
  method: string,
  path: string,
  body?: any,
  headers: any = {},
) {
  const response = await fetch(api + path, {
    method,
    headers: {
      Authorization: `Bearer ${user.key}`,
      'Content-Type': 'application/json',
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  const data = text ? JSON.parse(text) : null;
  assert.ok(
    response.ok,
    `${method} ${path} returned ${response.status}: ${JSON.stringify(data)}`,
  );
  return data;
}
async function credentials(user: any) {
  const value = await request(user, 'POST', '/api/sync/credentials');
  assert.equal(value.endpoint, sync);
  assert.equal(value.userId, user.id);
  const [header, payload, signature] = value.token.split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
  assert.equal(claims.sub, user.id);
  assert.equal(claims.aud, 'lucidity-sync');
  assert.equal(claims.exp - claims.iat, 300);
  const jwks = await (await fetch(api + '/api/sync/keys')).json();
  const kid = JSON.parse(Buffer.from(header, 'base64url').toString()).kid;
  assert.ok(
    verify(
      'RSA-SHA256',
      Buffer.from(`${header}.${payload}`),
      createPublicKey({
        key: jwks.keys.find((k: any) => k.kid === kid),
        format: 'jwk',
      }),
      Buffer.from(signature, 'base64url'),
    ),
  );
  return { ...value, expiresAt: new Date(value.expiresAt) };
}
function connector(user: any, lose?: { next: boolean }) {
  return taskConnector({
    assertActive() {},
    signal: new AbortController().signal,
    credentials: () => credentials(user),
    fetch: async (path, init) => {
      const response = await fetch(api + path, {
        ...init,
        headers: {
          ...init.headers,
          Authorization: `Bearer ${user.key}`,
          'Content-Type': 'application/json',
        },
      });
      if (lose?.next && response.ok) {
        lose.next = false;
        await response.arrayBuffer();
        throw new Error('Injected lost acknowledgment');
      }
      return response;
    },
  });
}
async function open(user: any, label: string, online = true) {
  const filename = join(runtime, `${label}.sqlite`);
  const db = new PowerSyncDatabase({
    schema: taskSyncSchema,
    database: { dbFilename: filename },
    logger: {
      log: ({ level }: any) => {
        if (level >= LogLevels.error) sdkErrors++;
      },
    },
  });
  clients.add(db);
  await db.init();
  await chmod(filename, 0o600);
  if (online) {
    await db.connect(connector(user));
    await until(
      async () => db.currentStatus.hasSynced === true,
      `first sync ${label}`,
    );
  }
  return db;
}
async function close(db: any) {
  await db.disconnect();
  await db.close();
  clients.delete(db);
}
const count = async (db: any, table = 'tasks') =>
  (await db.get(`SELECT count(*) AS n FROM ${table}`)).n;
const row = async (db: any, id: string) =>
  db.getOptional('SELECT * FROM tasks WHERE id=?', [id]);
async function projections(db: any, user: any) {
  for (const [table, columns] of Object.entries({
    tasks: taskColumns,
    projects: projectColumns,
    milestones: milestoneColumns,
    task_occurrences: occurrenceColumns,
  })) {
    const sourceTable =
      table === 'task_occurrences'
        ? 'task_sync_occurrences'
        : `task_sync_${table}`;
    const expected = (
      await pg.query(
        `SELECT id,payload FROM ${sourceTable} WHERE audience ? $1 ORDER BY id`,
        [user.id],
      )
    ).rows.map((r: any) =>
      Object.fromEntries([
        ['id', r.id],
        ...Object.entries(columns).map(([key, type]) => {
          const v = r.payload[key];
          return [
            key,
            v == null
              ? null
              : type.type === 'INTEGER' || type.type === 'REAL'
                ? Number(v)
                : typeof v === 'object'
                  ? JSON.stringify(v)
                  : String(v),
          ];
        }),
      ]),
    );
    const sql = `SELECT id,${Object.keys(columns).join(',')} FROM ${table} ORDER BY id`;
    await until(
      async () => isDeepStrictEqual(await db.getAll(sql), expected),
      `strict projection ${table}`,
    );
  }
}
try {
  await pg.connect();
  assert.equal(
    (await pg.query('SELECT current_database() AS name')).rows[0].name,
    'lucidity_sync_staging',
  );
  for (const user of fixtures) {
    await pg.query(
      'INSERT INTO users(id,email,name,handle) VALUES($1,$2,$3,$4)',
      [
        user.id,
        `${user.handle}@sync-staging.test`,
        `Staging ${user.name}`,
        user.handle,
      ],
    );
    await pg.query(
      'INSERT INTO api_keys(id,user_id,key_hash,key_prefix) VALUES($1,$2,$3,$4)',
      [
        uuidv7(),
        user.id,
        createHash('sha256').update(user.key).digest('hex'),
        user.key.slice(0, 12),
      ],
    );
  }
  for (const [path, method, status] of [
    ['/', 'GET', 200],
    ['/api/sync/keys', 'GET', 200],
    ['/api/sync/credentials', 'POST', 401],
    ['/api/tasks', 'GET', 401],
    ['/api/account', 'DELETE', 403],
    ['/api/github', 'GET', 403],
  ] as const)
    assert.equal((await fetch(api + path, { method })).status, status);
  assert.equal((await fetch('https://sync.lucidity.my')).status, 503);
  await credentials(owner);
  passed('HTTPS, route boundaries and API-issued JWT verification');
  const project = await request(owner, 'POST', '/api/projects', {
    name: 'Hosted rehearsal',
    description: 'null',
  });
  await request(owner, 'POST', `/api/projects/${project.id}/members`, {
    identifier: `@${member.handle}`,
    access: 'edit',
  });
  const parent = await request(owner, 'POST', '/api/tasks', {
    title: 'null',
    description: 'null',
    projectId: project.id,
  });
  await request(owner, 'POST', '/api/tasks', {
    title: 'Hosted child',
    projectId: project.id,
    parentTaskId: parent.id,
  });
  await request(owner, 'POST', '/api/tasks', {
    title: 'Hosted repeat',
    projectId: project.id,
    dueDate: '2030-01-01',
    recurringFrequency: 'daily',
  });
  await request(owner, 'POST', '/api/milestones', {
    projectId: project.id,
    name: 'Hosted milestone',
  });
  let a = await open(owner, 'owner'),
    b = await open(member, 'member'),
    c = await open(outsider, 'outsider');
  await until(async () => (await count(b)) === 3, 'shared initial tasks');
  assert.equal(await count(c), 0);
  assert.equal(await count(c, 'projects'), 0);
  assert.equal(await count(b, 'milestones'), 1);
  assert.ok((await count(b, 'task_occurrences')) > 0);
  await projections(b, member);
  passed('Authorized snapshot, outsider isolation and exact typed projections');
  await a.disconnect();
  const capture = {
    id: uuidv7(),
    planId: uuidv7(),
    text: 'Offline project',
    organizationId: null,
    capturedAt: new Date().toISOString(),
    timeZone: 'UTC',
    state: 'queued' as const,
    saveMode: 'local' as const,
    plan: literalProjectPlan('Offline project', null),
  };
  const captureScope = { accountId: owner.id, apiUrl: api };
  const captureRuntime = {
    ...captureScope,
    database: a,
    userId: owner.id,
    assertActive() {},
  };
  const offlineProject = {
    project: await saveLocalProjectCapture(
      capture,
      new AbortController().signal,
      captureScope,
      captureRuntime,
    ),
  };
  // The draft queue may restart before recording its acknowledgment.
  await saveLocalProjectCapture(
    capture,
    new AbortController().signal,
    captureScope,
    captureRuntime,
  );
  const offline = await saveTaskAction(a, owner.id, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Offline new project task',
      projectId: offlineProject.project.id,
      status: 'pending',
      priority: 500,
    },
  });
  assert.equal(offline.task.taskNumber, null);
  const pending = await a.getUploadQueueStats();
  assert.equal(pending.count, 2);
  await close(a);
  a = await open(owner, 'owner', false);
  assert.equal(
    (await row(a, offline.task.id)).title,
    'Offline new project task',
  );
  assert.equal((await a.getUploadQueueStats()).count, 2);
  passed(
    'Offline project/task creation and persistent queue across SQLite restart',
  );
  let start = performance.now();
  await a.connect(connector(owner));
  await until(
    async () =>
      !(await a.getUploadQueueStats()).count &&
      (await row(a, offline.task.id))?.task_number === 1,
    'offline creation convergence',
  );
  receipt.timings.offlineReconnectMs = Math.round(performance.now() - start);
  assert.equal(
    (
      await pg.query('SELECT count(*)::int n FROM tasks WHERE id=$1', [
        offline.task.id,
      ])
    ).rows[0].n,
    1,
  );
  passed(
    'Neon WebSocket transaction upload and authoritative project numbering',
  );
  await a.disconnect();
  await saveTaskAction(a, owner.id, {
    kind: 'update',
    taskId: parent.id,
    data: { projectId: offlineProject.project.id },
  });
  assert.equal((await row(a, parent.id)).task_number, null);
  await a.connect(connector(owner));
  await until(
    async () =>
      !(await a.getUploadQueueStats()).count &&
      (await row(a, parent.id))?.task_number != null,
    'offline project move',
  );
  const moved = await request(owner, 'GET', `/api/tasks/${parent.id}`);
  assert.equal(moved.id, parent.id);
  assert.equal(moved.projectId, offlineProject.project.id);
  assert.ok(
    moved.previousIdentifiers.includes(`${project.key}-${parent.taskNumber}`),
  );
  passed('Offline project move preserves UUID and records former identifier');
  await a.disconnect();
  const retry = await saveTaskAction(a, owner.id, {
    kind: 'create',
    data: {
      id: uuidv7(),
      title: 'Lost ack once',
      projectId: project.id,
      status: 'pending',
      priority: 500,
    },
  });
  await assert.rejects(
    connector(owner, { next: true }).uploadData(a),
    /Injected lost acknowledgment/,
  );
  assert.ok(await a.getNextCrudTransaction());
  await close(a);
  a = await open(owner, 'owner', false);
  await a.connect(connector(owner));
  await until(
    async () =>
      !(await a.getUploadQueueStats()).count &&
      (await row(a, retry.task.id))?.task_number != null,
    'lost acknowledgment replay',
  );
  assert.equal(
    (
      await pg.query(
        'SELECT count(*)::int n FROM task_sync_receipts WHERE user_id=$1 AND operation_id=$2',
        [owner.id, retry.operationId],
      )
    ).rows[0].n,
    1,
  );
  assert.equal(
    (
      await pg.query('SELECT count(*)::int n FROM tasks WHERE id=$1', [
        retry.task.id,
      ])
    ).rows[0].n,
    1,
  );
  passed('Lost acknowledgment survives restart and replays exactly once');
  await pg.query(
    "UPDATE tasks SET description='External SQL writer' WHERE id=$1",
    [retry.task.id],
  );
  await until(
    async () =>
      (await row(b, retry.task.id))?.description === 'External SQL writer',
    'external writer CDC',
  );
  passed('External database write reaches the connected member');
  if (process.env.STAGING_RESTART_REHEARSAL === '1') {
    await a.disconnect();
    const duringRestart = await saveTaskAction(a, owner.id, {
      kind: 'create',
      data: {
        id: uuidv7(),
        title: 'Pending during service restart',
        projectId: offlineProject.project.id,
        status: 'pending',
        priority: 500,
      },
    });
    // The operator controls only the isolated staging containers. A fresh run
    // directory and unique nonce prevent a stale receipt from satisfying this.
    const nonce = randomBytes(16).toString('hex');
    await writeFile(
      join(runtime, 'restart-ready.json'),
      JSON.stringify({ nonce, at: new Date().toISOString() }),
      { mode: 0o600 },
    );
    await until(
      async () => {
        try {
          const proof = JSON.parse(
            await readFile(join(runtime, 'restart-complete.json'), 'utf8'),
          );
          assert.equal(proof.nonce, nonce);
          assert.equal(proof.storageRestarted, true);
          assert.equal(proof.powerSyncRestarted, true);
          receipt.restart = proof;
          return true;
        } catch {
          return false;
        }
      },
      'operator staging-container restart receipt',
      180000,
    );
    await a.connect(connector(owner));
    await until(
      async () =>
        !(await a.getUploadQueueStats()).count &&
        (await row(a, duringRestart.task.id))?.task_number != null,
      'pending upload after service/storage restart',
    );
    await pg.query(
      "UPDATE tasks SET description='After service restart' WHERE id=$1",
      [retry.task.id],
    );
    await until(
      async () =>
        (await row(b, retry.task.id))?.description === 'After service restart',
      'member stream automatically reconnects after service restart',
    );
    passed(
      'Storage/service restart preserves pending upload and reconnects a live member',
    );
  }
  start = performance.now();
  const bulk = await pg.query(
    "INSERT INTO tasks(id,user_id,project_id,title) SELECT gen_random_uuid(),$1,$2,'Hosted load '||n FROM generate_series(1,1100)n RETURNING id",
    [owner.id, project.id],
  );
  receipt.timings.bulkInsertMs = Math.round(performance.now() - start);
  start = performance.now();
  const snapshot = await open(member, 'bulk-snapshot');
  await until(
    async () => (await count(snapshot)) >= 1102,
    '1100-row fresh snapshot',
  );
  receipt.timings.bulkSnapshotMs = Math.round(performance.now() - start);
  await projections(snapshot, member);
  await close(snapshot);
  await pg.query('DELETE FROM tasks WHERE id=ANY($1::uuid[])', [
    bulk.rows.map((r: any) => r.id),
  ]);
  await until(async () => (await count(b)) === 2, 'bulk delete checkpoint');
  passed(
    'More than 1100 tasks: fresh hosted snapshot, exact projection and deletion',
  );
  await b.disconnect();
  const rejected = await saveTaskAction(b, member.id, {
    kind: 'update',
    taskId: retry.task.id,
    data: { title: 'Offline after revoked sharing' },
  });
  await request(
    owner,
    'DELETE',
    `/api/projects/${project.id}/members/${member.id}`,
  );
  await b.connect(connector(member));
  await until(
    async () =>
      !(await b.getUploadQueueStats()).count && (await count(b)) === 0,
    'revocation checkpoint and rejection',
  );
  const recoveries = await b.getAll('SELECT command FROM task_sync_recoveries');
  assert.equal(recoveries.length, 1);
  assert.equal(
    JSON.parse(recoveries[0].command).operationId,
    rejected.operationId,
  );
  assert.equal(
    (await request(owner, 'GET', `/api/tasks/${retry.task.id}`)).title,
    'Lost ack once',
  );
  assert.equal(await count(b, 'projects'), 0);
  passed(
    'Offline rejected edit retained for recovery; revoked rows removed on reconnect',
  );
  await projections(a, owner);
  await projections(c, outsider);
  passed('Final account projections and empty outsider remain consistent');
  receipt.status = 'passed';
} catch (error: any) {
  receipt.status = 'failed';
  receipt.failure = String(error.message).replaceAll(
    decodeURIComponent(source.password),
    '[redacted]',
  );
  console.error(receipt.failure);
  process.exitCode = 1;
} finally {
  for (const db of clients) {
    await db.disconnect().catch(() => {});
    await db.close().catch(() => {});
  }
  // Retain synthetic fixtures for inspection; revoke every generated credential.
  try {
    await pg.query('DELETE FROM api_keys WHERE user_id=ANY($1::uuid[])', [
      fixtures.map((u) => u.id),
    ]);
    receipt.generatedKeysRemaining = (
      await pg.query(
        'SELECT count(*)::int AS n FROM api_keys WHERE user_id=ANY($1::uuid[])',
        [fixtures.map((u) => u.id)],
      )
    ).rows[0].n;
    assert.equal(receipt.generatedKeysRemaining, 0);
  } catch {
    receipt.status = 'failed';
    receipt.cleanupFailure = 'Could not verify synthetic API key revocation';
    process.exitCode = 1;
  }
  await pg.end().catch(() => {});
  receipt.finishedAt = new Date().toISOString();
  receipt.sdkErrors = sdkErrors;
  receipt.fixtureUserIds = fixtures.map((u) => u.id);
  receipt.cleanup =
    'Synthetic fixtures and local SQLite evidence retained. See generatedKeysRemaining for credential revocation verification.';
  await writeFile(
    join(runtime, 'result.json'),
    JSON.stringify(receipt, null, 2) + '\n',
    { mode: 0o600 },
  );
  console.log(
    JSON.stringify({
      status: receipt.status,
      groups: receipt.groups.length,
      timings: receipt.timings,
      sdkErrors,
    }),
  );
}
