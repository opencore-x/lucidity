import { drizzle, type NeonHttpDatabase } from 'drizzle-orm/neon-http';
import { neon, Pool, neonConfig } from '@neondatabase/serverless';
import { drizzle as drizzleSocket } from 'drizzle-orm/neon-serverless';
import { createRequire } from 'node:module';
import * as schema from './schema/index.js';

// This package is ESM ("type": "module"), so a bare `require` is undefined at
// runtime even though @types/node makes it typecheck. createRequire is how you
// get a synchronous, conditional load out of ESM.
const nodeRequire = createRequire(import.meta.url);

export * from './schema/tasks.js';
export * from './schema/taskAgentRuns.js';
export * from './schema/earlyPreview.js';
export * from './schema/users.js';
export * from './schema/fastAiUsage.js';
export * from './schema/githubContributions.js';
export * from './schema/githubConnections.js';
export * from './schema/projects.js';
export * from './schema/milestones.js';
export * from './schema/comments.js';
export * from './schema/lucidInvocations.js';
export * from './schema/taskEvents.js';
export * from './schema/taskSyncReceipts.js';
export * from './schema/taskTombstones.js';
export * from './schema/taskIdentifiers.js';
export * from './schema/taskOccurrences.js';
export * from './schema/reminderDelivery.js';
export * from './schema/codingActivities.js';
export * from './schema/apiKeys.js';
export * from './schema/timeSessions.js';
export * from './schema/projectMembers.js';
export * from './schema/organizations.js';
export * from './schema/requests.js';
export * from './schema/notifications.js';
export * from './schema/webhookAutomations.js';
export * from './schema/connections.js';
export * from './schema/conversations.js';
export * from './schema/journal.js';
export * from './schema/journalTaskReceipts.js';
export * from './schema/journalStorage.js';
export * from './schema/proposals.js';

// Re-export drizzle-orm helpers
export {
  eq,
  ne,
  and,
  or,
  desc,
  asc,
  lt,
  gt,
  lte,
  gte,
  isNull,
  isNotNull,
  inArray,
  sql,
} from 'drizzle-orm';
export type { SQL } from 'drizzle-orm';

/**
 * Neon in production, plain Postgres anywhere else.
 *
 * The neon-http driver speaks Neon's HTTP API, so it cannot talk to a local
 * Postgres at all — which is the reason this repo has never had a route-level
 * test. Branching on the host keeps production byte-identical (the prod URL is a
 * *.neon.tech pooler endpoint and takes the first path) while letting a test or
 * a local dev run point DATABASE_URL at localhost and get a working `db`.
 *
 * `pg` is a devDependency on purpose: the branch below only reaches it for a
 * non-Neon URL, which never happens in a deployed environment.
 */
// The return type is pinned to the Neon one deliberately. Letting TypeScript
// infer a union of the two driver types collapses row inference at every call
// site in the API — `db.select()` starts yielding `any`, and ~40 implicit-any
// errors appear in files nobody touched. The query-builder surface we use is
// identical across the two drivers; only the transport differs, so the cast is
// honest and it keeps every caller typed exactly as it was before.
export function createDb(databaseUrl: string): NeonHttpDatabase<typeof schema> {
  if (!databaseUrl.includes('neon.tech')) {
    // Loaded lazily so production never reaches for `pg`, a devDependency.
    const { drizzle: drizzleNode } = nodeRequire('drizzle-orm/node-postgres');
    const { Pool } = nodeRequire('pg');
    return drizzleNode(new Pool({ connectionString: databaseUrl }), {
      schema,
    }) as unknown as NeonHttpDatabase<typeof schema>;
  }
  const client = neon(databaseUrl);
  return drizzle(client, { schema });
}

/** Interactive transactions are used only by the durable task upload path. */
export function createTransactionDb(
  databaseUrl: string,
  webSocketConstructor: NonNullable<typeof neonConfig.webSocketConstructor>,
): NeonHttpDatabase<typeof schema> {
  if (!databaseUrl.includes('neon.tech')) return createDb(databaseUrl);
  neonConfig.webSocketConstructor = webSocketConstructor;
  return drizzleSocket(new Pool({ connectionString: databaseUrl, max: 5, idleTimeoutMillis: 30_000 }), {
    schema,
  }) as unknown as NeonHttpDatabase<typeof schema>;
}
export * from './schema/computers.js';
export * from './schema/computerCredentials.js';
export * from './schema/cardStudio.js';
export * from './schema/quickCapture.js';
export * from './schema/smartCapture.js';
export * from './schema/commandEvents.js';
export * from './schema/watchCapture.js';
export * from './schema/dayPlans.js';

export * from './schema/accountDeletions.js';

export * from './schema/goals.js';

export * from './schema/taskSyncProjection.js';

export * from './schema/messagingSafety.js';
export * from './schema/repositoryRouting.js';
export * from './schema/lucidFollowups.js';
export * from './schema/accountDevices.js';

export * from './schema/repositoryRequests.js';
