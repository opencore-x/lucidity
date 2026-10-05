import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { Database, Q } = require('@nozbe/watermelondb');
const SQLiteAdapter = require('@nozbe/watermelondb/adapters/sqlite').default;
const { synchronize } = require('@nozbe/watermelondb/sync');
const { schemaMigrations } = require('@nozbe/watermelondb/Schema/migrations');
const { schema, migrations, classes } = require('./schema.cjs');
export { Q };
export function openClient(root, account = 'owner', device = 'a', version = 1) {
  if (!['owner', 'collaborator', 'outsider'].includes(account) || !/^[a-z0-9_-]+$/.test(device)) throw new Error('Invalid database scope');
  mkdirSync(root, { recursive: true });
  const dbName = join(root, `${account}-${device}.db`);
  const adapter = new SQLiteAdapter({ schema: schema(version), migrations: version >= 2 ? migrations : schemaMigrations({ migrations: [] }), dbName, jsi: false });
  const database = new Database({ adapter, modelClasses: classes });
  return { database, account, dbName, version, token: account, endpoint: 'http://127.0.0.1:55082', bytes: 0 };
}
async function archive(client, table, id, values, merge = false, reason = 'pending-local-intent') {
  const collection = client.database.get('recoveries');
  const key = `recovery-${table}-${id}`;
  const existing = (await collection.query(Q.where('id', key)).fetch())[0];
  const intent = JSON.stringify({ ...(merge && existing ? JSON.parse(existing.intent) : {}), ...values });
  return existing ? existing.prepareUpdate(row => { row.intent = intent; row.reason = reason; }) : collection.prepareCreate(row => {
    row._raw.id = key; row.entity_id = id; row.table_name = table; row.intent = intent; row.reason = reason;
  });
}
export async function recoveries(client) {
  return (await client.database.get('recoveries').query().fetch()).map(row => ({ id: row.entity_id, collection: row.table_name, intent: JSON.parse(row.intent), reason: row.reason }));
}
export async function create(client, table, values) {
  return client.database.write(async () => {
    const record = client.database.get(table).prepareCreate(row => {
      if (values.id) row._raw.id = values.id;
      for (const [key, value] of Object.entries(values)) if (key !== 'id') row[key] = value;
    });
    await client.database.batch(record, await archive(client, table, record.id, values));
    return record;
  });
}
export async function edit(client, table, id, values) {
  return client.database.write(async () => {
    const record = await client.database.get(table).find(id);
    const pending = record._raw._status !== 'synced';
    await client.database.batch(record.prepareUpdate(row => {
      for (const [key, value] of Object.entries(values)) row[key] = value;
    }), await archive(client, table, id, values, pending));
    return record;
  });
}
export async function remove(client, table, id) {
  return client.database.write(async () => {
    const record = await client.database.get(table).find(id);
    await client.database.batch(record.prepareMarkAsDeleted(), await archive(client, table, id, { deleted: true }, true));
  });
}
export async function trash(client, id, deleting) {
  return client.database.write(async () => {
    const records = await client.database.get('tasks').query().fetch();
    const root = records.find(row => row.id === id);
    if (!root) throw new Error('Task not found');
    if (deleting === (root.deleted_at !== null)) return;
    if (!deleting && Date.now() - root.deleted_at > 30 * 86400000) throw new Error('Restore window expired');
    if (!deleting && root.parent_id && records.find(row => row.id === root.parent_id)?.deleted_at !== null) throw new Error('Restore the parent first');
    const descendants = new Set([id]);
    for (let changed = true; changed;) {
      changed = false;
      for (const row of records) if (descendants.has(row.parent_id) && !descendants.has(row.id)) { descendants.add(row.id); changed = true; }
    }
    const batch = deleting ? randomUUID() : root.deletion_batch;
    const targets = records.filter(row => deleting ? descendants.has(row.id) && row.deleted_at === null : row.deletion_batch === batch);
    const values = { deleted_at: deleting ? Date.now() : null, deletion_batch: deleting ? batch : null };
    const prepared = [];
    for (const row of targets) {
      const pending = row._raw._status !== 'synced';
      prepared.push(row.prepareUpdate(record => { record.deleted_at = values.deleted_at; record.deletion_batch = values.deletion_batch; }), await archive(client, 'tasks', row.id, values, pending));
    }
    await client.database.batch(prepared);
  });
}
async function tagDeletedIntents(client, changes) {
  await client.database.write(async () => {
    const updates = [];
    for (const [table, delta] of Object.entries(changes)) {
      for (const id of delta.deleted) {
        const local = (await client.database.get(table).query(Q.where('id', id)).fetch())[0];
        if (local && local._raw._status !== 'synced') updates.push(await archive(client, table, id, {}, true, 'remote-delete-or-access-revoked'));
      }
    }
    await client.database.batch(updates);
  });
}
export async function rows(client, table = 'tasks') {
  return (await client.database.get(table).query().fetch()).filter(record => table !== 'tasks' || record.deleted_at === null).map(record => ({ ...record._raw }));
}
export async function raw(client, table, id) {
  return { ...(await client.database.get(table).find(id))._raw };
}
export async function sync(client, hooks = {}) {
  const session = { account: client.account, token: client.token };
  const assertSession = () => {
    if (client.account !== session.account || client.token !== session.token || (['owner', 'collaborator', 'outsider'].includes(session.token) && session.token !== session.account)) throw new Error('Account session changed; pending work retained');
  };
  const request = async (route, body) => {
    assertSession();
    const json = JSON.stringify(body);
    const response = await fetch(`${client.endpoint}/${route}`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${client.token}` }, body: json,
    });
    const text = await response.text();
    assertSession();
    client.bytes += Buffer.byteLength(json) + Buffer.byteLength(text);
    if (!response.ok) throw Object.assign(new Error(text), { status: response.status });
    return JSON.parse(text);
  };
  return synchronize({
    database: client.database, migrationsEnabledAtVersion: 1, sendCreatedAsUpdated: true,
    pullChanges: async args => {
      const result = await request('pull', args);
      await tagDeletedIntents(client, result.changes);
      await hooks.afterPull?.(result);
      assertSession();
      return result;
    },
    pushChanges: async args => {
      await hooks.beforePush?.(args);
      const changes = Object.fromEntries(Object.entries(args.changes).filter(([table]) => table !== 'recoveries'));
      const result = await request('push', { ...args, changes, schemaVersion: client.version });
      await hooks.afterPush?.(result);
      assertSession();
      return result;
    },
  });
}
// Node-only cleanup. Native lifecycle tests must terminate the app instead.
export function close(client) {
  const bridge = require('@nozbe/watermelondb/adapters/sqlite/sqlite-node/DatabaseBridge').default;
  const tag = client.database.adapter.underlyingAdapter._tag;
  const connection = bridge.connections[tag];
  connection?.driver.database.instance.close();
  delete bridge.connections[tag];
}
