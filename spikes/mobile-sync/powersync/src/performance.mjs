import { performance } from 'node:perf_hooks';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { openClient, until, drained, insert } from './client.mjs';
import { fixtureId } from '../../fixtures.mjs';
const owner = fixtureId(1),
  name = `perf-${Date.now()}`;
let a = await openClient(name, owner);
const b = await openClient(`${name}-observer`, owner);
const measures = {
  platform: `Node ${process.version} on ${process.platform}-${process.arch}; not mobile performance`,
  fixtureSize: 10000,
};
const clientId = await a.db.getClientId();
try {
  const first = performance.now();
  await a.connect();
  await until(
    async () => (await a.db.get('SELECT count(*) n FROM tasks')).n === 10000,
    '10k fixture',
    30000,
  );
  measures.initialSyncMs = performance.now() - first;
  await b.connect();
  await until(
    async () => (await b.db.get('SELECT count(*) n FROM tasks')).n === 10000,
    '10k observer',
    30000,
  );
  await a.close();
  const cold = performance.now();
  a = await openClient(name, owner);
  await a.db.getAll('SELECT * FROM tasks');
  measures.coldLocalReadMs = performance.now() - cold;
  const reads = [];
  for (let i = 0; i < 10; i++) {
    const t = performance.now();
    await a.db.getAll('SELECT * FROM tasks WHERE project_id=?', [
      fixtureId(100),
    ]);
    reads.push(performance.now() - t);
  }
  measures.warmProject5000ReadMs = reads;
  const id = randomUUID(),
    t = performance.now();
  await insert(a.db, 'tasks', {
    id,
    owner_id: owner,
    project_id: fixtureId(100),
    title: 'Performance offline write',
    priority: 500,
    status: 'pending',
  });
  measures.localWriteMs = performance.now() - t;
  const reconnect = performance.now();
  await a.connect();
  await drained(a);
  await until(
    async () =>
      Boolean(await b.db.getOptional('SELECT id FROM tasks WHERE id=?', [id])),
    'observer sees write',
  );
  measures.reconnectMs = performance.now() - reconnect;
  measures.uploadPayloadBytes = a.connector.bytes;
} finally {
  await a.db.disconnect();
  await a.db.execute('PRAGMA wal_checkpoint(TRUNCATE)');
  await a.close();
  await b.close();
}
measures.localDatabaseBytes = (
  await stat(`.runtime/clients/${owner}-${name}.sqlite`)
).size;
const log = await readFile('.runtime/service.log', 'utf8');
const streams = log
  .split('\n')
  .filter((l) => l.includes('Sync stream complete') && l.includes(clientId))
  .map((l) => JSON.parse(l.slice(l.indexOf('{'))));
measures.downloadCompressedBytes = streams.reduce(
  (n, s) => n + s.data_sent_bytes,
  0,
);
measures.downloadLogicalBytes = streams.reduce(
  (n, s) => n + s.data_synced_bytes,
  0,
);
measures.nativeAppBytes = null;
await writeFile(
  'results/performance-10000.json',
  JSON.stringify(measures, null, 2) + '\n',
);
console.log(JSON.stringify(measures, null, 2));
