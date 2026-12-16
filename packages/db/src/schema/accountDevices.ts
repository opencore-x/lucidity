import { pgTable, uuid, varchar, timestamp, boolean, index, unique } from 'drizzle-orm/pg-core';
import { users } from './users.js';

// Authentication identities, not caller-supplied installation IDs, own these rows.
// Revoked rows remain as tombstones so a still-valid JWT cannot register again.
export const accountDevices = pgTable('account_devices', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  principal: varchar('principal', { length: 64 }).notNull(),
  authKind: varchar('auth_kind', { length: 16 }).notNull(),
  sessionId: varchar('session_id', { length: 256 }),
  legacy: boolean('legacy').notNull().default(false),
  installationId: varchar('installation_id', { length: 128 }).notNull(),
  installationProofHash: varchar('installation_proof_hash', { length: 64 }),
  installationGroupId: uuid('installation_group_id'),
  installationFirstSeenAt: timestamp('installation_first_seen_at', { withTimezone: true }),
  localComputerId: varchar('local_computer_id', { length: 128 }),
  localComputerProofHash: varchar('local_computer_proof_hash', { length: 64 }),
  name: varchar('name', { length: 120 }).notNull(),
  customName: boolean('custom_name').notNull().default(false),
  kind: varchar('kind', { length: 16 }).notNull(),
  role: varchar('role', { length: 16 }).notNull(),
  appVersion: varchar('app_version', { length: 120 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
}, table => [unique('account_devices_principal').on(table.userId, table.principal), index('account_devices_user').on(table.userId), index('account_devices_auth').on(table.principal)]);
