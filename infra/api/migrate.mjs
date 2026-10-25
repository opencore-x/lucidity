import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../packages/db/package.json', import.meta.url));
const { Client } = require('pg');
const { drizzle } = require('drizzle-orm/node-postgres');
const { migrate } = require('drizzle-orm/node-postgres/migrator');
const { readMigrationFiles } = require('drizzle-orm/migrator');

export function migrationUrl(value) {
  const url = new URL(value);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw new Error('Expected PostgreSQL');
  // Session locks and timeouts need a direct connection, not Neon's transaction pooler.
  if (url.hostname.endsWith('.neon.tech')) url.hostname = url.hostname.replace('-pooler.', '.');
  return url.href;
}

export function verifyLedger(migrations, rows) {
  const latest = Math.max(0, ...rows.map(row => Number(row.created_at)));
  if (latest > migrations.at(-1).folderMillis) throw new Error('Database is newer than this release');
  for (const migration of migrations) {
    if (migration.folderMillis > latest) continue;
    const applied = rows.find(row => Number(row.created_at) === migration.folderMillis);
    if (applied?.hash !== migration.hash) throw new Error('Applied migration history differs from this release');
  }
  // Retain older historical entries that are not in the current journal.
}

export async function migrateRelease(databaseUrl, migrationsFolder = fileURLToPath(new URL('../../packages/db/drizzle', import.meta.url))) {
  const client = new Client({ connectionString: migrationUrl(databaseUrl), connectionTimeoutMillis: 15_000 });
  try {
    await client.connect();
    await client.query("SET lock_timeout = '5s'; SET statement_timeout = '60s'");
    const { rows: [lock] } = await client.query("SELECT pg_try_advisory_lock(hashtext('lucidity-api-migrations')) AS acquired");
    if (!lock.acquired) throw new Error('Another database migration is running');
    const { rows: [table] } = await client.query("SELECT to_regclass('drizzle.__drizzle_migrations') AS name");
    const rows = table.name
      ? (await client.query('SELECT hash, created_at FROM drizzle.__drizzle_migrations')).rows
      : [];
    verifyLedger(readMigrationFiles({ migrationsFolder }), rows);
    await migrate(drizzle(client), { migrationsFolder });
  } finally {
    await client.end(); // Also releases the session advisory lock on failure.
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await migrateRelease(process.env.DATABASE_MIGRATION_URL || process.env.DATABASE_URL);
    console.log('API database migrations complete');
  } catch (error) {
    // Database errors can include connection material or row contents.
    console.error(`API migration failed (${error.cause?.code || error.code || error.message.replace(/postgres(?:ql)?:\/\/\S+/g, '[redacted]')})`);
    process.exitCode = 1;
  }
}
