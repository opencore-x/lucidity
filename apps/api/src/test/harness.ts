import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Hono } from 'hono';

/**
 * Route-level integration tests, against a real Postgres.
 *
 * These exist because the authorization layer was previously untested where it
 * actually breaks. The pure policy function had exhaustive unit tests; nothing
 * checked that the ~40 route handlers *call* it — and all three leaks fixed in
 * #264 lived in exactly that gap. A unit test proves the rule, only a request
 * proves the wiring.
 *
 * Skipped entirely when TEST_DATABASE_URL is absent, so `pnpm test` on a machine
 * without Postgres stays green rather than failing for the wrong reason. CI
 * provides one as a service container.
 *
 * This only works at all because `createDb` selects node-postgres for a non-Neon
 * URL — the neon-http driver speaks Neon's HTTP API and cannot reach a local
 * Postgres, which is the real reason this repo never had route tests.
 */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
export const hasDb = Boolean(TEST_DATABASE_URL);

/**
 * Clerk's middleware runs ahead of every route and throws on a malformed
 * publishable key — even for a request that only carries a `luc_` API key and
 * never touches Clerk. So tests need a well-formed one, not a real one: the key
 * is just `pk_test_` + base64 of a frontend API host.
 */
export function setTestEnv() {
  process.env.NODE_ENV = 'test';
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.CLERK_PUBLISHABLE_KEY =
    'pk_test_' + Buffer.from('example.clerk.accounts.dev$').toString('base64');
  process.env.CLERK_SECRET_KEY = 'sk_test_harness';
}

export type TestUser = { id: string; email: string; name: string; handle: string; key: string };

/** Alice owns things, Bob is the colleague, Carol is the outsider. */
export const ALICE: TestUser = {
  id: '01900000-0000-7000-8000-0000000000a1',
  email: 'alice@harness.test',
  name: 'Alice',
  handle: 'alice',
  key: 'luc_harness_alice_000000',
};
export const BOB: TestUser = {
  id: '01900000-0000-7000-8000-0000000000a2',
  email: 'bob@harness.test',
  name: 'Bob',
  handle: 'bob',
  key: 'luc_harness_bob_00000000',
};
export const CAROL: TestUser = {
  id: '01900000-0000-7000-8000-0000000000a3',
  email: 'carol@elsewhere.test',
  name: 'Carol',
  handle: 'carol',
  key: 'luc_harness_carol_000000',
};
export const USERS = [ALICE, BOB, CAROL];

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

const MIGRATIONS_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../../packages/db/drizzle',
);

/**
 * Bring the schema up, then wipe and reseed.
 *
 * Runs the real migration SQL rather than a hand-written CREATE TABLE script —
 * a maintained copy of the schema is exactly how a suite drifts away from what
 * actually ships.
 */
export async function resetDatabase(db: {
  execute: (q: string) => Promise<unknown>;
}, options: { betaAccess?: boolean } = {}): Promise<void> {
  // Track what has run rather than probing for one table from one migration. The
  // old guard was `to_regclass('public.organizations')`, which meant that once the
  // database existed no LATER migration ever applied — so adding a table left the
  // test schema silently stale, and it surfaced as the TRUNCATE below failing on a
  // table you had just written, which reads as a typo rather than as "migrations
  // did not run".
  await db.execute(
    `create table if not exists _applied_migrations (
       file text primary key,
       applied_at timestamptz not null default now()
     )`,
  );
  const done = (await db.execute(`select file from _applied_migrations`)) as {
    rows: { file: string }[];
  };
  const already = new Set(done.rows.map((r) => r.file));

  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort()) {
    if (already.has(file)) continue;
    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8').replaceAll(
      '--> statement-breakpoint',
      '',
    );
    await db.execute(sql);
    await db.execute(`insert into _applied_migrations (file) values ('${file}')`);
  }

  await db.execute(`
    TRUNCATE TABLE
      notifications, invitations, requests, message_receipts, messages, standup_projects,
      conversation_participants, conversations, membership_requests, organization_domains, organization_members, organizations,
      time_sessions, comments, tasks, milestones, project_members, projects,
      api_keys, users, capture_service_state, account_deletions
    RESTART IDENTITY CASCADE
  `);
  await db.execute(`INSERT INTO capture_service_state(id) VALUES ('jev')`);

  for (const u of USERS) {
    await db.execute(
      `INSERT INTO users (id, email, name, handle)
       VALUES ('${u.id}', '${u.email}', '${u.name}', '${u.handle}')`,
    );
    await db.execute(
      `INSERT INTO api_keys (id, user_id, key_hash, key_prefix)
       VALUES ('${u.id.replace('a', 'c')}', '${u.id}', '${sha256(u.key)}', 'luc_harn')`,
    );
    // The fixture people have agreed to AI features, so a grant alone decides the
    // existing suites. Consent's own tests delete this row first.
    await db.execute(
      `INSERT INTO ai_consents (user_id, granted, disclosure_version) VALUES ('${u.id}', true, 'harness')`,
    );
  }
  if (options.betaAccess === false) await db.execute(`DELETE FROM feature_grants WHERE reason = 'Fast AI beta'`);
}

export type ApiResponse = { status: number; body: any };

/** A request helper bound to one app and one user's API key. */
export function as(app: Hono, user: TestUser) {
  return async (
    method: string,
    path: string,
    body?: unknown,
  ): Promise<ApiResponse> => {
    const res = await app.request(path, {
      method,
      headers: {
        Authorization: `Bearer ${user.key}`,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    return { status: res.status, body: parsed };
  };
}
