import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequire } from 'node:module';
import { mkdtempSync, cpSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrationUrl, verifyLedger, migrateRelease } from '../migrate.mjs';

test('migration connections bypass only the Neon pooler and retain credentials/TLS', () => {
  const input = 'postgresql://user:encoded%40password@ep-example-pooler.region.aws.neon.tech/db?sslmode=verify-full';
  assert.equal(migrationUrl(input), input.replace('-pooler.', '.'));
  assert.equal(migrationUrl('postgresql://localhost/local'), 'postgresql://localhost/local');
  assert.throws(() => migrationUrl('https://example.com'), /PostgreSQL/);
});

test('history checks reject modified, missing and newer migrations while retaining historical rows', () => {
  const migrations = [{ folderMillis: 100, hash: 'a' }, { folderMillis: 200, hash: 'b' }];
  verifyLedger(migrations, []);
  verifyLedger(migrations, [{ created_at: '100', hash: 'a' }, { created_at: '150', hash: 'historic' }]);
  assert.throws(() => verifyLedger(migrations, [{ created_at: 100, hash: 'changed' }]), /differs/);
  assert.throws(() => verifyLedger(migrations, [{ created_at: 200, hash: 'b' }]), /differs/);
  assert.throws(() => verifyLedger(migrations, [{ created_at: 300, hash: 'newer' }]), /newer/);
});

test('real migrations are repeatable, serialized and transactional', { skip: !process.env.MIGRATION_TEST_DATABASE_URL }, async t => {
  const url = new URL(process.env.MIGRATION_TEST_DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'Use a local disposable PostgreSQL server');
  const require = createRequire(new URL('../../../packages/db/package.json', import.meta.url));
  const { Client } = require('pg');
  const admin = new Client({ connectionString: url.href });
  await admin.connect();
  const name = `lucidity_migrations_test_${process.pid}_${Date.now()}`;
  await admin.query(`CREATE DATABASE "${name}"`);
  url.pathname = `/${name}`;
  const client = new Client({ connectionString: url.href });
  t.after(async () => { await client.end(); await admin.query(`DROP DATABASE "${name}"`); await admin.end(); });
  await client.connect();
  await migrateRelease(url.href);
  const count = async () => Number((await client.query('SELECT count(*) FROM drizzle.__drizzle_migrations')).rows[0].count);
  const applied = await count();
  assert.ok(applied > 0);
  await migrateRelease(url.href);
  assert.equal(await count(), applied);

  await client.query("SELECT pg_advisory_lock(hashtext('lucidity-api-migrations'))");
  await assert.rejects(migrateRelease(url.href), /Another database migration/);
  await client.query("SELECT pg_advisory_unlock(hashtext('lucidity-api-migrations'))");

  const folder = mkdtempSync(join(tmpdir(), 'api-migration-failure-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(new URL('../../../packages/db/drizzle', import.meta.url), folder, { recursive: true });
  const journalPath = join(folder, 'meta/_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
  journal.entries.push({ ...journal.entries.at(-1), idx: journal.entries.length, when: journal.entries.at(-1).when + 1, tag: '9999_failure' });
  writeFileSync(journalPath, JSON.stringify(journal));
  writeFileSync(join(folder, '9999_failure.sql'), 'CREATE TABLE migration_failure_probe(id int);\n--> statement-breakpoint\nSELECT 1 / 0;');
  await assert.rejects(migrateRelease(url.href, folder));
  assert.equal(await count(), applied);
  assert.equal((await client.query("SELECT to_regclass('migration_failure_probe') AS name")).rows[0].name, null);
});
