import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  setTestEnv,
  resetDatabase,
  as,
  ALICE,
  BOB,
  CAROL,
} from '../../../apps/api/src/test/harness.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const requirePilot = createRequire(
  path.join(repo, 'spikes/mobile-sync/powersync/package.json'),
);
const {
  PowerSyncDatabase,
  Schema,
  Table,
  column,
  createConsoleLogger,
  LogLevels,
} = requirePilot('@powersync/node');
const { Client } = requirePilot('pg');
const source = process.env.TEST_DATABASE_URL!;
const storage = process.env.POWERSYNC_TEST_STORAGE_URL!;
for (const [url, name] of [
  [source, 'lucidity_sync_download_test'],
  [storage, 'lucidity_sync_download_storage'],
]) {
  const parsed = new URL(url);
  assert.ok(
    ['localhost', '127.0.0.1', 'postgres'].includes(parsed.hostname) &&
      parsed.pathname === `/${name}`,
    'Use only the dedicated disposable replication databases',
  );
}
const runtime = path.join(repo, '.context/powersync-acceptance');
await mkdir(runtime, { recursive: true });
const port = Number(process.env.POWERSYNC_TEST_PORT ?? 55089);
const keyPort = port + 1;
const endpoint = `http://127.0.0.1:${port}`;
setTestEnv();
process.env.POWERSYNC_URL = endpoint;
process.env.POWERSYNC_PRIVATE_KEY = generateKeyPairSync('rsa', {
  modulusLength: 2048,
})
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString();
const { createApp } = await import('../../../apps/api/src/app.js');
const { db } = await import('../../../apps/api/src/lib/db.js');
const app = createApp().app;
const alice = as(app, ALICE);
const pg = new Client({ connectionString: source });
const pgStorage = new Client({ connectionString: storage });
await pg.connect();
await pgStorage.connect();
const clients: any[] = [];
let service: ReturnType<typeof spawn> | undefined;
const keys = createServer(async (_req, res) => {
  const response = await app.request('/api/sync/keys');
  res.writeHead(response.status, { 'content-type': 'application/json' });
  res.end(await response.text());
});
async function until(check: () => Promise<boolean>, message: string) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (service?.exitCode != null)
      throw new Error(`PowerSync exited ${service.exitCode}`);
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out: ${message}`);
}
// These columns deliberately include nullable UUIDs, dates, JSON, numbers and
// booleans. Row counts alone cannot detect JSON null becoming the text "null"
// (or 0 in a numeric SQLite view), which hides Inbox/tasks and breaks UUID parsing.
const downloadColumns = {
  tasks: {
    title: column.text,
    description: column.text,
    project_id: column.text,
    milestone_id: column.text,
    parent_task_id: column.text,
    assignee_id: column.text,
    assignee: column.text,
    previous_identifiers: column.text,
    position: column.real,
    due_date: column.text,
    completed_at: column.text,
    deleted_at: column.text,
    reminder_at: column.text,
    current_occurrence_id: column.text,
    recurrence_version: column.integer,
  },
  projects: {
    name: column.text,
    description: column.text,
    organization_id: column.text,
    previous_keys: column.text,
    is_archived: column.integer,
  },
  milestones: {
    name: column.text,
    project_id: column.text,
    description: column.text,
    due_date: column.text,
  },
  task_occurrences: {
    task_id: column.text,
    state: column.text,
    version: column.integer,
    ordinal: column.integer,
    due_date: column.text,
    completed_at: column.text,
    reminder_at: column.text,
    one_time_reminder_at: column.text,
  },
};
async function assertProjectedRows(client: any, userId: string) {
  for (const [table, columns] of Object.entries(downloadColumns)) {
    const sourceTable =
      table === 'task_occurrences'
        ? 'task_sync_occurrences'
        : `task_sync_${table}`;
    const sourceRows = (
      await pg.query(
        `SELECT id,payload FROM ${sourceTable} WHERE audience ? $1 ORDER BY id`,
        [userId],
      )
    ).rows;
    const expected = sourceRows.map((row: any) =>
      Object.fromEntries([
        ['id', row.id],
        ...Object.entries(columns).map(([name, type]) => {
          const value = row.payload[name];
          // Match the declared SQLite column affinity, preserving SQL NULL and
          // distinguishing a real free-text "null" from JSON null.
          return [
            name,
            value == null
              ? null
              : type === column.integer || type === column.real
                ? Number(value)
                : typeof value === 'object'
                  ? JSON.stringify(value)
                  : String(value),
          ];
        }),
      ]),
    );
    let downloaded;
    try {
      await until(async () => {
        downloaded = await client.getAll(
          `SELECT id,${Object.keys(columns).join(',')} FROM ${table} ORDER BY id`,
        );
        return isDeepStrictEqual(downloaded, expected);
      }, `strict ${table} projection equality`);
    } catch {
      assert.deepEqual(
        downloaded,
        expected,
        `${table}: downloaded scalar types and values`,
      );
    }
  }
}
async function open(user: typeof ALICE) {
  const schema = new Schema({
    ...Object.fromEntries(
      Object.entries(downloadColumns).map(([name, columns]) => [
        name,
        new Table(columns),
      ]),
    ),
    project_access: new Table({ user_access: column.text }),
  });
  const client = new PowerSyncDatabase({
    schema,
    database: {
      dbFilename: path.join(runtime, `${user.id}-${Date.now()}.sqlite`),
    },
    logger: createConsoleLogger({ minLevel: LogLevels.error }),
  });
  clients.push(client);
  await client.init();
  await client.connect({
    fetchCredentials: async () => {
      const response = await as(app, user)('POST', '/api/sync/credentials');
      assert.equal(response.status, 200);
      return response.body;
    },
    uploadData: async () => {
      throw new Error('This download acceptance client never writes');
    },
  });
  await client.waitForFirstSync();
  return client;
}
const count = async (client: any, table: string) =>
  (await client.get('SELECT count(*) AS n FROM ' + table)).n;
try {
  await new Promise<void>((resolve, reject) => {
    keys.once('error', reject);
    keys.listen(keyPort, '127.0.0.1', resolve);
  });
  assert.equal(
    (
      await pg.query(
        'SELECT count(*)::int AS n FROM pg_replication_slots WHERE database=current_database() AND active',
      )
    ).rows[0].n,
    0,
    "Stop this test database's active replication first",
  );
  await pg.query(
    "SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots WHERE database=current_database() AND slot_name LIKE 'powersync_%'",
  );
  await pgStorage.query('DROP SCHEMA IF EXISTS powersync CASCADE');
  await resetDatabase(db as any);
  await pg.query('DROP PUBLICATION IF EXISTS powersync');
  await pg.query(
    'CREATE PUBLICATION powersync FOR TABLE task_sync_tasks, task_sync_projects, task_sync_milestones, task_sync_occurrences, task_sync_project_access',
  );
  for (const table of [
    'task_sync_tasks',
    'task_sync_projects',
    'task_sync_milestones',
    'task_sync_occurrences',
    'task_sync_project_access',
  ])
    await pg.query(`ALTER TABLE ${table} REPLICA IDENTITY FULL`);
  await pg.query(
    "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='lucidity_sync_acceptance') THEN CREATE ROLE lucidity_sync_acceptance WITH LOGIN REPLICATION PASSWORD 'local-test-only'; END IF; END $$",
  );
  await pg.query('GRANT USAGE ON SCHEMA public TO lucidity_sync_acceptance');
  await pg.query(
    'GRANT SELECT ON task_sync_tasks,task_sync_projects,task_sync_milestones,task_sync_occurrences,task_sync_project_access TO lucidity_sync_acceptance',
  );
  const replicationSource = new URL(source);
  replicationSource.username = 'lucidity_sync_acceptance';
  replicationSource.password = 'local-test-only';
  const restricted = new Client({
    connectionString: replicationSource.toString(),
  });
  await restricted.connect();
  await assert.rejects(
    restricted.query('SELECT * FROM users'),
    /permission denied/,
  );
  await assert.rejects(
    restricted.query('DELETE FROM task_sync_tasks'),
    /permission denied/,
  );
  await restricted.end();
  const project = (
    await alice('POST', '/api/projects', {
      name: 'Download acceptance',
      description: 'null',
    })
  ).body.id;
  await alice('POST', `/api/projects/${project}/members`, {
    identifier: '@bob',
    access: 'edit',
  });
  const parent = (
    await alice('POST', '/api/tasks', {
      title: 'null',
      description: 'null',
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
  const repeating = (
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
  // A linked public project must not become a stranger's enumerable offline data.
  await pg.query("UPDATE projects SET visibility='public' WHERE id=$1", [
    project,
  ]);
  const serviceUri = (url: string) => {
    const parsed = new URL(url);
    parsed.password ||= 'local-test-only';
    return parsed.toString();
  };
  await writeFile(
    path.join(runtime, 'service.yaml'),
    `replication:\n  connections:\n    - type: postgresql\n      uri: ${replicationSource.toString()}\n      sslmode: disable\nstorage:\n  type: postgresql\n  uri: ${serviceUri(storage)}\n  sslmode: disable\nport: ${port}\nsync_rules:\n  path: ${path.join(repo, 'infra/powersync/sync-rules.yaml')}\nclient_auth:\n  jwks_uri: http://127.0.0.1:${keyPort}/api/sync/keys\n  audience: [lucidity-sync]\n  block_local_jwks: false\ntelemetry:\n  disable_telemetry_sharing: true\n`,
  );
  const entry = requirePilot.resolve('@powersync/service-image/lib/entry.js');
  const containerImage = process.env.POWERSYNC_TEST_IMAGE;
  service = containerImage
    ? spawn(
        'docker',
        [
          'run',
          '--rm',
          '--network=host',
          '-v',
          `${runtime}:${runtime}:ro`,
          '-v',
          `${path.join(repo, 'infra/powersync/sync-rules.yaml')}:${path.join(repo, 'infra/powersync/sync-rules.yaml')}:ro`,
          containerImage,
          'start',
          '-c',
          path.join(runtime, 'service.yaml'),
        ],
        { cwd: runtime, stdio: ['ignore', 'pipe', 'pipe'] },
      )
    : spawn(
        process.execPath,
        [entry, 'start', '-c', path.join(runtime, 'service.yaml')],
        { cwd: runtime, stdio: ['ignore', 'pipe', 'pipe'] },
      );
  const log = createWriteStream(path.join(runtime, 'service.log'));
  service.stdout!.pipe(log);
  service.stderr!.pipe(log);
  await until(async () => {
    try {
      return (await fetch(`${endpoint}/probes/liveness`)).ok;
    } catch {
      return false;
    }
  }, 'service startup');
  await until(
    async () =>
      (await readFile(path.join(runtime, 'service.log'), 'utf8')).includes(
        'Activated new replication stream',
      ),
    'CDC snapshot',
  );
  const owner = await open(ALICE),
    member = await open(BOB),
    outsider = await open(CAROL);
  await until(
    async () => (await count(member, 'tasks')) === 3,
    'initial task download',
  );
  assert.equal(await count(outsider, 'tasks'), 0);
  assert.equal(await count(outsider, 'projects'), 0);
  assert.equal(await count(member, 'milestones'), 1);
  assert.ok((await count(member, 'task_occurrences')) > 0);
  assert.equal(
    (
      await member.get('SELECT user_access FROM project_access WHERE id=?', [
        project,
      ])
    ).user_access,
    'edit',
  );
  assert.equal(
    (await member.get('SELECT is_archived FROM projects WHERE id=?', [project]))
      .is_archived,
    0,
  );
  await assertProjectedRows(member, BOB.id);
  assert.deepEqual(
    await member.get(
      'SELECT title,description,parent_task_id,position,deleted_at FROM tasks WHERE id=?',
      [parent],
    ),
    {
      title: 'null',
      description: 'null',
      parent_task_id: null,
      position: null,
      deleted_at: null,
    },
  );
  const bulk = await pg.query(
    `INSERT INTO tasks(id,user_id,project_id,title) SELECT gen_random_uuid(),$1,$2,'Bulk ' || n FROM generate_series(1,1100) n RETURNING id`,
    [ALICE.id, project],
  );
  await until(
    async () => (await count(member, 'tasks')) === 1103,
    'more than 1000 tasks in one account bucket',
  );
  await pg.query('DELETE FROM tasks WHERE id=ANY($1::uuid[])', [
    bulk.rows.map((row: any) => row.id),
  ]);
  await until(
    async () => (await count(member, 'tasks')) === 3,
    'bulk deletions',
  );
  await pg.query('UPDATE tasks SET assignee_id=$1 WHERE id=$2', [
    BOB.id,
    child,
  ]);
  await pg.query("UPDATE users SET name='Bob renamed' WHERE id=$1", [BOB.id]);
  await until(
    async () =>
      JSON.parse(
        (await member.get('SELECT assignee FROM tasks WHERE id=?', [child]))
          .assignee ?? 'null',
      )?.name === 'Bob renamed',
    'assignee profile CDC',
  );
  assert.deepEqual(
    Object.keys(
      JSON.parse(
        (await member.get('SELECT assignee FROM tasks WHERE id=?', [child]))
          .assignee,
      ),
    ).sort(),
    ['avatarUrl', 'handle', 'id', 'name'],
  );
  await pg.query(
    "UPDATE tasks SET title='Written outside the API' WHERE id=$1",
    [child],
  );
  await until(
    async () =>
      (await member.get('SELECT title FROM tasks WHERE id=?', [child]))
        .title === 'Written outside the API',
    'other writer CDC',
  );
  // Check the live CDC path in both directions as well as the initial snapshot:
  // literal text stays text, zero stays zero, and a cleared value becomes NULL.
  await pg.query(
    "UPDATE tasks SET description='null',position=0,assignee_id=NULL WHERE id=$1",
    [child],
  );
  await assertProjectedRows(member, BOB.id);
  assert.deepEqual(
    await member.get(
      'SELECT description,position,assignee FROM tasks WHERE id=?',
      [child],
    ),
    { description: 'null', position: 0, assignee: null },
  );
  await pg.query(
    'UPDATE tasks SET description=NULL,position=NULL WHERE id=$1',
    [child],
  );
  await assertProjectedRows(member, BOB.id);
  const org = '01900000-0000-7000-8000-0000000000ff';
  await pg.query(
    "INSERT INTO organizations(id,name,handle,created_by,invite_token) VALUES($1,'Privacy','replicationorg',$2,'replicationorg')",
    [org, ALICE.id],
  );
  await pg.query(
    'INSERT INTO requests(id,task_id,organization_id,is_private) VALUES($1,$2,$3,true)',
    [org, parent, org],
  );
  await until(
    async () => (await count(member, 'tasks')) === 1,
    'private ancestor revokes both root and descendant',
  );
  assert.equal(await count(owner, 'tasks'), 3);
  await member.disconnect();
  await pg.query('UPDATE tasks SET parent_task_id=NULL WHERE id=$1', [child]);
  await pg.query('UPDATE requests SET is_private=false WHERE task_id=$1', [
    parent,
  ]);
  await member.connect({
    fetchCredentials: async () =>
      (await as(app, BOB)('POST', '/api/sync/credentials')).body,
    uploadData: async () => {},
  });
  await until(
    async () => (await count(member, 'tasks')) === 3,
    'offline client catches privacy and ancestry changes',
  );
  await alice('DELETE', `/api/tasks/${repeating.id}`);
  await until(
    async () =>
      !!(
        await member.get('SELECT deleted_at FROM tasks WHERE id=?', [
          repeating.id,
        ])
      ).deleted_at,
    'Trash for editor',
  );
  await pg.query(
    "UPDATE project_members SET access='view' WHERE project_id=$1 AND user_id=$2",
    [project, BOB.id],
  );
  await until(
    async () =>
      (await count(member, 'tasks')) === 2 &&
      (await count(member, 'task_occurrences')) === 0,
    'view role revokes Trash and occurrences',
  );
  await pg.query(
    'DELETE FROM project_members WHERE project_id=$1 AND user_id=$2',
    [project, BOB.id],
  );
  await until(
    async () =>
      (await count(member, 'tasks')) === 0 &&
      (await count(member, 'projects')) === 0 &&
      (await count(member, 'milestones')) === 0 &&
      (await count(member, 'project_access')) === 0,
    'membership revocation clears all local downloaded tables',
  );
  await pg.query('UPDATE projects SET organization_id=$1 WHERE id=$2', [
    org,
    project,
  ]);
  await pg.query(
    "INSERT INTO organization_members(id,organization_id,user_id,role) VALUES(gen_random_uuid(),$1,$2,'member')",
    [org, CAROL.id],
  );
  await until(
    async () => (await count(outsider, 'tasks')) === 3,
    'new active organization member',
  );
  await pg.query(
    'UPDATE organization_members SET suspended_at=now() WHERE organization_id=$1 AND user_id=$2',
    [org, CAROL.id],
  );
  await until(
    async () =>
      (await count(outsider, 'tasks')) === 0 &&
      (await count(outsider, 'projects')) === 0,
    'organization suspension',
  );
  await pg.query(
    "INSERT INTO project_members(id,project_id,user_id,access,invited_by) VALUES(gen_random_uuid(),$1,$2,'view',$3)",
    [project, CAROL.id, ALICE.id],
  );
  // A suspended member is a removed member: an explicit grant added now must not
  // bring the project back (migration 0092 and resolveProjectAccessLevels agree).
  const granted = await pg.query(
    'SELECT 1 FROM task_sync_project_access WHERE project_id=$1 AND user_id=$2',
    [project, CAROL.id],
  );
  if (granted.rowCount !== 0)
    throw new Error('explicit project access granted a suspended member');
  await pg.query(
    'UPDATE organization_members SET suspended_at=NULL WHERE organization_id=$1 AND user_id=$2',
    [org, CAROL.id],
  );
  await until(
    async () => (await count(outsider, 'tasks')) === 3,
    'reinstated organization member',
  );
  await pg.query(
    'DELETE FROM organization_members WHERE organization_id=$1 AND user_id=$2',
    [org, CAROL.id],
  );
  await until(
    async () => (await count(outsider, 'tasks')) === 2,
    'explicit project access still grants someone who is not an organization member',
  );
  const result = {
    service: '1.27.0',
    checkedAt: new Date().toISOString(),
    assertions: [
      'real API JWT/JWKS authentication',
      'source role direct SQL grants deny users SELECT and projection DELETE',
      'strict downloaded nullable UUID/date/number/JSON equality with source projections',
      'literal null text, numeric zero and boolean false survive snapshot and CDC',
      '1100+ tasks without per-task bucket explosion',
      'initial tasks/projects/milestones/occurrences',
      'public-link non-enumeration',
      'direct PostgreSQL writer',
      'recursive private request revocation',
      'offline privacy and ancestry catch-up',
      'Trash write access',
      'membership revocation removes every table',
      'suspended members lose explicit access; explicit access still grants non-members',
      'assignee display without email',
    ],
  };
  await writeFile(
    path.join(runtime, 'result.json'),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result, null, 2));
} finally {
  for (const client of clients) await client.close();
  if (service && service.exitCode === null) {
    const exited = once(service, 'exit');
    service.kill('SIGTERM');
    const force = setTimeout(() => service!.kill('SIGKILL'), 5000);
    await exited;
    clearTimeout(force);
  }
  await new Promise<void>((resolve) => keys.close(() => resolve()));
  await pg.end();
  await pgStorage.end();
}
