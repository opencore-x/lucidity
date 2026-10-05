import {
  PowerSyncDatabase,
  createConsoleLogger,
  LogLevels,
} from '@powersync/node';
import { importPKCS8, SignJWT } from 'jose';
import { readFile, mkdir } from 'node:fs/promises';
import { makeSchema } from './schema.mjs';
export async function tokenFor(account, expired = false) {
  const key = await importPKCS8(
    await readFile('.runtime/private.pem', 'utf8'),
    'RS256',
  );
  return new SignJWT({})
    .setProtectedHeader({ alg: 'RS256', kid: 'pilot' })
    .setSubject(account)
    .setAudience('lucidity-pilot')
    .setIssuedAt()
    .setExpirationTime(expired ? '0s' : '1h')
    .sign(key);
}
export async function openClient(name, account, { upgraded = false } = {}) {
  await mkdir('.runtime/clients', { recursive: true });
  const db = new PowerSyncDatabase({
    schema: makeSchema(upgraded),
    database: { dbFilename: `.runtime/clients/${account}-${name}.sqlite` },
    logger: createConsoleLogger({ minLevel: LogLevels.error }),
  });
  await db.init();
  const connector = {
    expired: false,
    paused: false,
    dropNext: false,
    delayNext: 0,
    version: 1,
    uploads: 0,
    bytes: 0,
    async fetchCredentials() {
      return {
        endpoint: 'http://127.0.0.1:55081',
        token: await tokenFor(account, this.expired),
      };
    },
    async uploadData(database) {
      if (this.paused) throw Error('Pilot transport offline');
      const tx = await database.getNextCrudTransaction();
      if (!tx) return;
      const client = await database.getClientId();
      const operations = tx.crud.map((op) => ({
        operationId: `${client}:${op.clientId}`,
        table: op.table,
        id: op.id,
        op: op.op,
        data: op.opData,
        metadata: op.metadata ? JSON.parse(op.metadata) : null,
      }));
      const headers = {
        'content-type': 'application/json',
        authorization: `Bearer ${await tokenFor(account, this.expired)}`,
      };
      if (this.dropNext) {
        headers['x-pilot-drop-response'] = '1';
        this.dropNext = false;
      }
      if (this.delayNext) {
        headers['x-pilot-delay-response'] = String(this.delayNext);
        this.delayNext = 0;
      }
      const body = JSON.stringify({ version: this.version, operations });
      this.bytes += Buffer.byteLength(body);
      this.uploads++;
      const response = await fetch('http://127.0.0.1:55083/write', {
        method: 'POST',
        headers,
        body,
      });
      if (!response.ok) throw Error(`Upload HTTP ${response.status}`);
      const { results } = await response.json();
      for (let i = 0; i < results.length; i++)
        if (!results[i].accepted)
          await database.execute(
            'INSERT OR REPLACE INTO rejected(id,payload,reason) VALUES(?,?,?)',
            [
              operations[i].operationId,
              JSON.stringify(operations[i]),
              results[i].reason,
            ],
          );
      await tx.complete();
    },
  };
  return {
    db,
    connector,
    account,
    name,
    async connect() {
      await db.connect(connector, { retryDelayMs: 200 });
    },
    async close() {
      await db.disconnect();
      await db.close();
    },
  };
}
export async function until(fn, message, timeout = 15000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw Error(`Timed out: ${message}`);
}
export async function drained(client) {
  await until(
    async () => !(await client.db.getCrudBatch()),
    'upload queue drained',
  );
}
export async function insert(db, table, row) {
  const keys = Object.keys(row);
  await db.execute(
    `INSERT INTO ${table}(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`,
    Object.values(row),
  );
}
