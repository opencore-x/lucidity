import { createRequire } from 'node:module';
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
  if (!/^[a-z0-9_-]+$/.test(account + device)) throw new Error('Invalid database scope');
  mkdirSync(root, { recursive: true });
  const dbName = join(root, `${account}-${device}.db`);
  const adapter = new SQLiteAdapter({ schema: schema(version), migrations: version >= 2 ? migrations : schemaMigrations({ migrations: [] }), dbName, jsi: false });
  const database = new Database({ adapter, modelClasses: classes });
  return { database, account, dbName, version, token: account, endpoint: 'http://127.0.0.1:55082', bytes: 0 };
}
export async function create(client, table, values) {
  return client.database.write(() => client.database.get(table).create(record => {
    if (values.id) record._raw.id = values.id;
    for (const [key, value] of Object.entries(values)) if (key !== 'id') record[key] = value;
  }));
}
export async function edit(client, table, id, values) {
  return client.database.write(async () => (await client.database.get(table).find(id)).update(record => {
    for (const [key, value] of Object.entries(values)) record[key] = value;
  }));
}
export async function remove(client, table, id) {
  return client.database.write(async () => (await client.database.get(table).find(id)).markAsDeleted());
}
export async function rows(client, table = 'tasks') {
  return (await client.database.get(table).query().fetch()).map(record => ({ ...record._raw }));
}
export async function raw(client, table, id) {
  return { ...(await client.database.get(table).find(id))._raw };
}
export async function sync(client, hooks = {}) {
  const request = async (route, body) => {
    const json = JSON.stringify(body);
    const response = await fetch(`${client.endpoint}/${route}`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${client.token}` }, body: json,
    });
    const text = await response.text();
    client.bytes += Buffer.byteLength(json) + Buffer.byteLength(text);
    if (!response.ok) throw Object.assign(new Error(text), { status: response.status });
    return JSON.parse(text);
  };
  return synchronize({
    database: client.database, migrationsEnabledAtVersion: 1, sendCreatedAsUpdated: true,
    pullChanges: async args => {
      const result = await request('pull', args);
      await hooks.afterPull?.(result);
      return result;
    },
    pushChanges: async args => {
      await hooks.beforePush?.(args);
      const result = await request('push', { ...args, schemaVersion: client.version });
      await hooks.afterPush?.(result);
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
