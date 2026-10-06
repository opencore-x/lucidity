import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
import { PilotBackend } from '../src/backend.mjs';
import { openClient, create, edit, remove, rows, raw, sync, close, recoveries, trash } from '../src/client.mjs';
import { seed, task, taskId, projectId } from '../src/fixtures.mjs';
const require = createRequire(import.meta.url);
const contract = JSON.parse(readFileSync(new URL('../../acceptance.json', import.meta.url)));
const results = contract.cases.map(row => ({ id: row.id, state: row.id.startsWith('native-') ? 'blocked' : 'untested', platform: row.id.startsWith('native-') ? row.id.slice(7) : `Node ${process.version} ${process.platform}-${process.arch}; SQLite via official Node adapter`, detail: row.id.startsWith('native-') ? 'Standalone native app prepared; coordinator owns native build and launch evidence.' : '' }));
const measurements = [];
const result = (id, state, detail) => Object.assign(results.find(row => row.id === id), { state, detail });
async function child(root, endpoint, mode) {
  const proc = fork(new URL('./restart-worker.mjs', import.meta.url), [root, endpoint, mode], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
  const message = await new Promise((resolve, reject) => { proc.once('message', resolve); proc.once('error', reject); proc.once('exit', code => { if (code) reject(new Error(`Child exited ${code}`)); }); });
  if (mode === 'save') { const ended = new Promise(resolve => proc.once('exit', resolve)); proc.kill('SIGKILL'); await ended; }
  else await new Promise(resolve => proc.once('exit', resolve));
  return message;
}

test('WatermelonDB SDK observations (includes documented acceptance gaps)', async t => {
  const backend = new PilotBackend(); await backend.init(); const port = await backend.listen(0);
  const endpoint = `http://127.0.0.1:${port}`;
  async function scenario(id, run, size = 1000) {
    await t.test(id, async () => {
      await backend.reset(); await seed(backend, size);
      const root = mkdtempSync(join(tmpdir(), 'watermelon-acceptance-')); const clients = [];
      const open = (account = 'owner', device = 'a', version = 1) => { const client = openClient(root, account, device, version); client.endpoint = endpoint; clients.push(client); return client; };
      try {
        const detail = await run({ open, root, backend });
        if (results.some(row => row.id === id) && results.find(row => row.id === id).state === 'untested') result(id, 'passed', detail);
      } catch (error) { if (results.some(row => row.id === id)) result(id, 'failed', error.message); throw error; }
      finally { for (const client of clients) close(client); rmSync(root, { recursive: true, force: true }); }
    });
  }
  try {
    await scenario('offline-restart', async ({ root }) => {
      await child(root, endpoint, 'save');
      const reopened = await child(root, 'http://127.0.0.1:1', 'read');
      assert.deepEqual(reopened, { count: 1001, created: true, edited: 'Edited before SIGKILL', pending: 2 });
      return 'A separate process pulled 1,000 tasks, saved one create and one edit, then was SIGKILLed. Fresh process reopened with unreachable API: all 1,001 records and both pending writes retained. Mobile sign-in/launch still untested.';
    });
    await scenario('offline-unvisited-project', async ({ open }) => {
      const a = open(); await sync(a); a.endpoint = 'http://127.0.0.1:1';
      const all = await rows(a); assert.equal(all.filter(row => row.project_id !== projectId).length, 500);
      return 'Initial full account sync stored 500 tasks in the second project before any project query; all readable with unreachable API. No mobile screen exercised.';
    });
    await scenario('reconnect-crud', async ({ open }) => {
      const a = open(), b = open('owner', 'b'); await sync(a); await sync(b);
      await create(a, 'tasks', task('offline-create')); await edit(a, 'tasks', taskId(4), { title: 'Offline edit' });
      await edit(a, 'tasks', taskId(5), { status: 'completed' }); await remove(a, 'tasks', taskId(6));
      const saved = await raw(a, 'tasks', taskId(7)); await trash(a, taskId(7), true); await trash(a, taskId(7), false);
      await trash(a, taskId(0), true); await sync(a); await sync(b);
      assert.equal((await rows(b)).some(row => row.id === taskId(0) || row.id === taskId(1)), false);
      close(a); const reopened = open(); await trash(reopened, taskId(0), false); await sync(reopened); await sync(b);
      assert.equal((await raw(b, 'tasks', taskId(4))).title, 'Offline edit');
      assert.equal((await raw(b, 'tasks', taskId(5))).status, 'completed');
      assert.equal((await raw(b, 'tasks', taskId(7))).title, saved.title);
      assert.equal((await raw(b, 'tasks', taskId(1))).parent_id, taskId(0));
      assert.equal((await raw(b, 'tasks', taskId(0))).deleted_at, null); assert.equal((await raw(b, 'tasks', taskId(1))).deleted_at, null);
      await assert.rejects(raw(b, 'tasks', taskId(6))); assert.equal((await raw(b, 'tasks', 'offline-create')).title, 'Offline task');
      return 'Create/edit/complete/delete synchronized. Custom deleted_at/deletion_batch fields and atomic descendant writes preserve identity for Undo before sync and after server sync plus SQLite reopen. Parent/subtask IDs remained stable. App-level trash modeling is extra code; SDK hard deletion is reserved for final server tombstones.';
    });
    await scenario('lost-acknowledgment', async ({ open }) => {
      const a = open(); await sync(a); await create(a, 'tasks', task('lost-ack'));
      await assert.rejects(sync(a, { afterPush: () => { throw new Error('response lost after commit'); } }));
      assert.equal((await raw(a, 'tasks', 'lost-ack'))._status, 'created');
      await sync(a);
      assert.equal((await backend.pool.query("SELECT count(*)::int AS n FROM records WHERE id='lost-ack'")).rows[0].n, 1);
      assert.equal((await raw(a, 'tasks', 'lost-ack'))._status, 'synced');
      return 'Dropped successful response after PostgreSQL commit. SDK retained dirty record, re-pulled and retried stable UUID; exactly one server task. General side effects need separate receipts.';
    });
    await scenario('dependent-creation', async ({ open }) => {
      const a = open(); await sync(a);
      await create(a, 'projects', { id: 'new-project', name: 'Offline project', owner: 'owner' });
      await create(a, 'tasks', task('new-parent', 'new-project'));
      await create(a, 'tasks', task('new-child', 'new-project', { parent_id: 'new-parent' }));
      await sync(a); const b = open('owner', 'b'); await sync(b);
      assert.equal((await raw(b, 'tasks', 'new-child')).parent_id, 'new-parent');
      return 'Project then parent then child uploaded in one transaction and appeared on another client. Custom backend orders collections and validates parent/project relationships; reverse-order dependencies need a further pass.';
    });
    await scenario('newer-local-edit', async ({ open }) => {
      const a = open(); await sync(a); await edit(a, 'tasks', taskId(0), { title: 'First edit' });
      await sync(a, { afterPush: () => edit(a, 'tasks', taskId(0), { title: 'Newer edit' }) });
      assert.equal((await raw(a, 'tasks', taskId(0))).title, 'Newer edit'); assert.equal((await raw(a, 'tasks', taskId(0)))._status, 'updated');
      await sync(a); assert.equal((await backend.pool.query('SELECT raw FROM records WHERE id=$1', [taskId(0)])).rows[0].raw.title, 'Newer edit');
      return 'Newer local title written after server commit but before SDK acknowledgment remained dirty and uploaded on the next sync. SDK record comparison supplied protection.';
    });
    await scenario('concurrent-fields', async ({ open }) => {
      const a = open(), b = open('owner', 'b'); await sync(a); await sync(b);
      await edit(a, 'tasks', taskId(0), { title: 'Device A title' }); await edit(b, 'tasks', taskId(0), { description: 'Device B description' });
      await sync(a); await sync(b); await sync(a);
      assert.equal((await raw(a, 'tasks', taskId(0))).title, 'Device A title'); assert.equal((await raw(a, 'tasks', taskId(0))).description, 'Device B description');
      return 'Default per-column client-wins resolver retained independently changed title and description after two clients reconciled.';
    });
    await scenario('same-field-conflict', async ({ open }) => {
      const a = open(), b = open('owner', 'b'); await sync(a); await sync(b);
      for (let round = 0; round < 3; round++) {
        await edit(a, 'tasks', taskId(0), { title: `A${round}` }); await edit(b, 'tasks', taskId(0), { title: `B${round}` });
        await sync(a); await sync(b); await sync(a); assert.equal((await raw(a, 'tasks', taskId(0))).title, `B${round}`);
      }
      return 'Three repeated rounds: the last reconnecting client B won the same title field even if its offline intent was older. Default resolver; no custom conflict resolver.';
    });
    await scenario('delete-edit-conflict', async ({ open }) => {
      const a = open(), b = open('owner', 'b'); await sync(a); await sync(b);
      await edit(b, 'tasks', taskId(0), { title: 'Valuable unsynced edit' }); await remove(a, 'tasks', taskId(0));
      await sync(a); await sync(b, { afterPull: () => edit(b, 'tasks', taskId(0), { title: 'Newest edit raced with delete pull' }) }); await assert.rejects(raw(b, 'tasks', taskId(0)));
      close(b); const reopened = open('owner', 'b');
      assert.equal((await recoveries(reopened)).find(row => row.id === taskId(0)).intent.title, 'Newest edit raced with delete pull');
      return 'Remote deletion won. Custom local-only archive committed atomically with the edit retained even an edit racing after pull and before remote apply, including after database reopen. It is available for copy/export; does not automatically recreate deleted tasks.';
    });
    await scenario('delete-after-pull-race', async ({ open }) => {
      const a = open(); await sync(a); await edit(a, 'tasks', taskId(0), { title: 'Pending when server deletes after pull' });
      await assert.rejects(sync(a, { afterPull: () => backend.transaction(db => backend.destroy(db, 'tasks', taskId(0))) }), error => error.status === 409);
      assert.equal((await backend.pool.query('SELECT count(*)::int AS n FROM records WHERE id=$1', [taskId(0)])).rows[0].n, 0);
      assert.equal((await raw(a, 'tasks', taskId(0)))._status, 'updated');
      await sync(a); await assert.rejects(raw(a, 'tasks', taskId(0)));
      assert.equal((await backend.pool.query('SELECT count(*)::int AS n FROM records WHERE id=$1', [taskId(0)])).rows[0].n, 0);
      close(a); const reopened = open();
      assert.equal((await recoveries(reopened)).find(row => row.id === taskId(0)).intent.title, 'Pending when server deletes after pull');
    });
    await scenario('external-writer', async ({ open }) => {
      const a = open(), b = open('owner', 'b'); await sync(a); await sync(b);
      const server = (await backend.pool.query('SELECT raw FROM records WHERE id=$1', [taskId(4)])).rows[0].raw;
      await backend.external('tasks', { ...server, title: 'Existing API write' }, projectId);
      await backend.transaction(db => backend.destroy(db, 'tasks', taskId(0)));
      await sync(a); await sync(b);
      for (const client of [a, b]) {
        assert.equal((await raw(client, 'tasks', taskId(4))).title, 'Existing API write');
        await assert.rejects(raw(client, 'tasks', taskId(0))); await assert.rejects(raw(client, 'tasks', taskId(1)));
      }
      return 'Synthetic API-style mutation used the same event writer; both clients received title edit and recursive parent/subtask tombstones. Real Lucidity API/MCP routes are not wired into this ledger yet.';
    });
    await scenario('recurring-occurrence', async ({ open }) => {
      const a = open(), b = open('owner', 'b'); await sync(a); await sync(b);
      const occurrence = (await raw(a, 'tasks', taskId(2))).occurrence;
      await create(a, 'completions', { id: 'occurrence-a', task_id: taskId(2), occurrence });
      await create(b, 'completions', { id: 'occurrence-b', task_id: taskId(2), occurrence });
      await assert.rejects(sync(a, { afterPush: () => { throw new Error('lost acknowledgment'); } }));
      await sync(b); await sync(a); await sync(b);
      const server = (await backend.pool.query('SELECT raw FROM records WHERE id=$1', [taskId(2)])).rows[0].raw;
      assert.equal(server.occurrence, occurrence + 1);
      assert.equal((await backend.pool.query('SELECT count(*)::int AS n FROM occurrence_receipts')).rows[0].n, 1);
      return 'Custom immutable completion records capture occurrence number; Postgres unique(task,occurrence) receipts make two devices and lost-ack retry advance once. Row status replication alone is rejected for recurring completions. Daily interval only; Lucidity timezone/monthly rules untested.';
    });
    await scenario('expired-auth', async ({ open }) => {
      const a = open(); await sync(a); await edit(a, 'tasks', taskId(0), { title: 'Pending while expired' }); a.token = 'expired';
      await assert.rejects(sync(a), error => error.status === 401);
      assert.equal((await raw(a, 'tasks', taskId(0))).title, 'Pending while expired'); assert.equal((await raw(a, 'tasks', taskId(0)))._status, 'updated');
      a.token = 'owner'; await sync(a); assert.equal((await raw(a, 'tasks', taskId(0)))._status, 'synced');
      return 'Synthetic HTTP401 stopped sync before sending; local reads and dirty flags survived; correct token resumed. Clerk credential lifecycle/mobile navigation untested.';
    });
    await scenario('account-isolation', async ({ open }) => {
      const owner = open(); await sync(owner); await create(owner, 'tasks', task('owner-pending'));
      const outsider = open('outsider'); await sync(outsider); assert.equal((await rows(outsider)).length, 0);
      await create(outsider, 'projects', { id: 'outsider-project', name: 'Outsider', owner: 'outsider' });
      await create(outsider, 'tasks', task('outsider-task', 'outsider-project')); await sync(outsider);
      assert.equal((await backend.pool.query("SELECT count(*)::int AS n FROM records WHERE id='owner-pending'")).rows[0].n, 0);
      await assert.rejects(sync(owner, { afterPull: () => { owner.token = 'outsider'; } }), /session changed/);
      assert.equal((await raw(owner, 'tasks', 'owner-pending'))._status, 'created');
      owner.token = 'owner'; await sync(owner); assert.equal((await rows(owner)).some(row => row.id === 'outsider-task'), false);
      assert.equal((await recoveries(outsider)).some(row => row.id === 'owner-pending'), false);
      return 'Separate account+device filenames and server membership filters prevented read/upload crossover while owner had pending work. Synthetic account switch after pull aborted before apply/upload; local-only recovery records also stayed isolated. Clerk/mobile navigation remains untested.';
    });
    await scenario('permission-revoked', async ({ open }) => {
      const collaborator = open('collaborator'); await sync(collaborator);
      const shared = (await rows(collaborator))[0]; await edit(collaborator, 'tasks', shared.id, { title: 'Pending with revoked permission' });
      await backend.permission(shared.project_id, 'collaborator', false); await sync(collaborator);
      assert.equal((await rows(collaborator)).length, 0);
      assert.notEqual((await backend.pool.query('SELECT raw FROM records WHERE id=$1', [shared.id])).rows[0].raw.title, 'Pending with revoked permission');
      close(collaborator); const reopened = open('collaborator');
      assert.equal((await recoveries(reopened)).find(row => row.id === shared.id).intent.title, 'Pending with revoked permission');
      assert.equal((await backend.pool.query("SELECT count(*)::int AS n FROM records WHERE collection='recoveries'")).rows[0].n, 0);
      return 'Revocation removed accessible project/task rows and prevented server write; changed-field intent survived in account-scoped local-only archive after reopen. Export is explicit; no unauthorized restore/upload.';
    });
    await scenario('permanent-rejection', async ({ open }) => {
      const a = open(); await sync(a); await create(a, 'tasks', task('invalid', projectId, { title: '' })); await create(a, 'tasks', task('valid'));
      await sync(a); assert.equal((await raw(a, 'tasks', 'invalid'))._status, 'created'); assert.equal((await raw(a, 'tasks', 'valid'))._status, 'synced');
      await edit(a, 'tasks', 'invalid', { title: 'Recovered title' }); await sync(a); assert.equal((await raw(a, 'tasks', 'invalid'))._status, 'synced');
      return 'Custom validation returned SDK experimentalRejectedIds; invalid task stayed dirty/readable while valid task synchronized. Editing rejected title then retrying recovered it. Typed rejection reason UI/backoff remains to implement.';
    });
    await scenario('disk-failure', async ({ open }) => {
      const a = open(); await sync(a); await create(a, 'tasks', task('already-saved'));
      const bridge = require('@nozbe/watermelondb/adapters/sqlite/sqlite-node/DatabaseBridge').default;
      const sqlite = bridge.connections[a.database.adapter.underlyingAdapter._tag].driver.database.instance;
      sqlite.pragma(`max_page_count=${sqlite.pragma('page_count', { simple: true })}`);
      await assert.rejects(create(a, 'tasks', task('too-big', projectId, { description: 'x'.repeat(2_000_000) })), /full/i);
      const reader = open('owner', 'a'); assert.equal((await raw(reader, 'tasks', 'already-saved'))._status, 'created'); await assert.rejects(raw(reader, 'tasks', 'too-big'));
      return 'Actual SQLite max_page_count constrained growth: 2MB insert rejected SQLITE_FULL, prior pending task remained on disk, failed new row absent after reopening. UI success reporting and real mobile full filesystem still untested.';
    });
    await scenario('schema-upgrade', async ({ open }) => {
      const old = open(); await sync(old); await edit(old, 'tasks', taskId(0), { title: 'Pending before migration' }); close(old);
      const upgraded = open('owner', 'a', 2); assert.equal((await raw(upgraded, 'tasks', taskId(0))).title, 'Pending before migration');
      assert.equal((await raw(upgraded, 'tasks', taskId(0)))._status, 'updated'); await sync(upgraded);
      assert.equal((await raw(upgraded, 'tasks', taskId(3))).priority, 500);
      const returning = open('owner', 'legacy', 1); await sync(returning); await edit(returning, 'tasks', taskId(4), { title: 'Old pending' }); backend.minimumVersion = 2;
      await assert.rejects(sync(returning), error => error.status === 426); assert.equal((await raw(returning, 'tasks', taskId(4)))._status, 'updated');
      return 'SQLite schema1→2 added priority and retained pending edit; migration pull populated server priority500. Minimum-version HTTP426 preserved old-client pending work. Production upgrade UX and broader schema evolution untested.';
    });
    for (const size of [1000, 10000]) await scenario(`performance-${size}`, async ({ open, root }) => {
      const a = open(); const start = performance.now(); await sync(a); const initialSyncMs = performance.now() - start;
      close(a); const coldStart = performance.now(); const reopened = open(); assert.equal((await rows(reopened)).length, size); const coldLocalReadMs = performance.now() - coldStart;
      const writeStart = performance.now(); await create(reopened, 'tasks', task(`perf-${size}`)); const localWriteMs = performance.now() - writeStart;
      const bytesBefore = reopened.bytes; const reconnectStart = performance.now(); await sync(reopened); const reconnectMs = performance.now() - reconnectStart;
      measurements.push({ fixtureSize: size, initialSyncMs, coldLocalReadMs, localWriteMs, reconnectMs, bytesTransferred: reopened.bytes - bytesBefore, initialSyncBytes: a.bytes, localDatabaseBytes: statSync(reopened.dbName).size, nativeAppBytes: null, platform: process.platform + '-' + process.arch, note: 'Single headless Node measurement, includes JS database setup/read; HTTP JSON body bytes only. Not comparable to phone/other engine runtime.' });
    }, size);
  } finally {
    await backend.stop();
    mkdirSync(new URL('../results/', import.meta.url), { recursive: true });
    writeFileSync(new URL('../results/acceptance.json', import.meta.url), JSON.stringify({ measuredAt: new Date().toISOString(), command: 'npm test', sdk: '@nozbe/watermelondb@0.28.0', storage: 'better-sqlite3@13.0.3; PostgreSQL16 localhost', nativeStatus: 'blocked; coordinator CI pending', results, measurements }, null, 2) + '\n');
  }
});
