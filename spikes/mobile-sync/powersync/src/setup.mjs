import pg from 'pg';
import { mkdir, writeFile } from 'node:fs/promises';
import { generateKeyPair, exportJWK, exportPKCS8 } from 'jose';
import { createFixtures } from '../../fixtures.mjs';
export const source =
  process.env.PILOT_DATABASE_URL ??
  'postgresql://sync_pilot:pilot-local-only@127.0.0.1:55085/pilot_powersync';
export const storage =
  process.env.PILOT_STORAGE_URL ??
  'postgresql://sync_pilot:pilot-local-only@127.0.0.1:55085/pilot_powersync_storage';
export function assertIsolated(url) {
  const parsed = new URL(url);
  if (
    !['127.0.0.1', 'localhost', 'postgres'].includes(parsed.hostname) ||
    !/^\/pilot_powersync(?:_storage)?$/.test(parsed.pathname)
  )
    throw new Error('Only isolated local pilot DBs permitted');
}
assertIsolated(source);
assertIsolated(storage);
if (
  new URL(source).pathname !== '/pilot_powersync' ||
  new URL(storage).pathname !== '/pilot_powersync_storage'
)
  throw Error('Source and storage require their distinct pilot database names');
function serviceUri(uri) {
  const parsed = new URL(uri);
  parsed.password ||= 'pilot-local-only';
  return parsed.toString();
}
const db = new pg.Client({ connectionString: source });
await db.connect();
const active = await db.query(
  "SELECT 1 FROM pg_replication_slots WHERE database=current_database() AND slot_name LIKE 'powersync_%' AND active",
);
if (active.rowCount)
  throw Error(
    'Stop the pilot PowerSync service before resetting its databases',
  );
await db.query(
  "SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots WHERE database=current_database() AND slot_name LIKE 'powersync_%'",
);
const buckets = new pg.Client({ connectionString: storage });
await buckets.connect();
await buckets.query('DROP SCHEMA IF EXISTS powersync CASCADE');
await buckets.end();
await db.query(`CREATE TABLE IF NOT EXISTS projects(id text PRIMARY KEY,owner_id text NOT NULL,title text NOT NULL);
CREATE TABLE IF NOT EXISTS memberships(id text PRIMARY KEY,project_id text NOT NULL REFERENCES projects,account_id text NOT NULL);
CREATE TABLE IF NOT EXISTS tasks(id text PRIMARY KEY,owner_id text NOT NULL,project_id text REFERENCES projects,parent_task_id text REFERENCES tasks,title text NOT NULL,description text DEFAULT '',status text DEFAULT 'pending',priority integer DEFAULT 500,due_date text,recurring_frequency text,occurrence_id text,notes text);
CREATE TABLE IF NOT EXISTS receipts(account_id text,operation_id text,result jsonb NOT NULL,PRIMARY KEY(account_id,operation_id));
CREATE TABLE IF NOT EXISTS tombstones(id text PRIMARY KEY,table_name text NOT NULL);
ALTER TABLE projects REPLICA IDENTITY FULL; ALTER TABLE tasks REPLICA IDENTITY FULL; ALTER TABLE memberships REPLICA IDENTITY FULL;`);
const pub = await db.query(
  "SELECT 1 FROM pg_publication WHERE pubname='powersync'",
);
if (!pub.rowCount)
  await db.query(
    'CREATE PUBLICATION powersync FOR TABLE projects,tasks,memberships',
  );
const fixture = createFixtures(Number(process.env.FIXTURE_SIZE ?? 1000));
await db.query('BEGIN');
await db.query(
  'TRUNCATE receipts,tombstones,memberships,tasks,projects CASCADE',
);
for (const p of fixture.projects)
  await db.query('INSERT INTO projects VALUES($1,$2,$3)', [
    p.id,
    p.ownerId,
    p.title,
  ]);
for (const [i, m] of fixture.memberships.entries())
  await db.query('INSERT INTO memberships VALUES($1,$2,$3)', [
    `membership-${i}`,
    m.projectId,
    m.accountId,
  ]);
for (const t of fixture.tasks)
  await db.query(
    'INSERT INTO tasks(id,owner_id,project_id,parent_task_id,title,description,status,priority,due_date,recurring_frequency,occurrence_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
    [
      t.id,
      t.ownerId,
      t.projectId,
      t.parentTaskId,
      t.title,
      t.description,
      t.status,
      t.priority,
      t.dueDate,
      t.recurringFrequency,
      t.occurrenceId,
    ],
  );
await db.query('COMMIT');
await db.end();
await mkdir('.runtime', { recursive: true });
const { publicKey, privateKey } = await generateKeyPair('RS256', {
  extractable: true,
});
const jwk = {
  ...(await exportJWK(publicKey)),
  kid: 'pilot',
  alg: 'RS256',
  use: 'sig',
};
await writeFile('.runtime/private.pem', await exportPKCS8(privateKey), {
  mode: 0o600,
});
await writeFile('.runtime/jwks.json', JSON.stringify({ keys: [jwk] }));
const rules = `bucket_definitions:\n  accessible_projects:\n    parameters: SELECT project_id FROM memberships WHERE account_id = request.user_id()\n    data:\n      - SELECT * FROM projects WHERE id = bucket.project_id\n      - SELECT * FROM tasks WHERE project_id = bucket.project_id\n`;
await writeFile('.runtime/sync-rules.yaml', rules);
await writeFile(
  '.runtime/service.yaml',
  `replication:\n  connections:\n    - type: postgresql\n      uri: ${serviceUri(source)}\n      sslmode: disable\nstorage:\n  type: postgresql\n  uri: ${serviceUri(storage)}\n  sslmode: disable\nport: 55081\nsync_rules:\n  path: sync-rules.yaml\nclient_auth:\n  jwks: ${JSON.stringify({ keys: [jwk] })}\n  audience: [lucidity-pilot]\ntelemetry:\n  disable_telemetry_sharing: true\n`,
);
console.log(
  `Seeded ${fixture.tasks.length} synthetic tasks; PowerSync service configured on 55081.`,
);
