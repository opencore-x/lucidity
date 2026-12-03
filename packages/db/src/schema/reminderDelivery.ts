import { pgTable, uuid, varchar, timestamp, integer, bigint, boolean, unique, index, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './users.js';
import { tasks } from './tasks.js';
import { taskOccurrences } from './taskOccurrences.js';
import { notifications } from './notifications.js';
import { lucidFollowups } from './lucidFollowups.js';

export const reminderDevices = pgTable('reminder_devices', {
  sessionPrincipal: varchar('session_principal', { length: 64 }),
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  pushToken: varchar('push_token', { length: 200 }).notNull().unique(),
  appId: varchar('app_id', { length: 100 }).notNull(),
  disabled: boolean('disabled').notNull().default(false),
  registrationRevision: bigint('registration_revision', { mode: 'number' }).notNull().default(0),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
export const reminderDeliveries = pgTable('reminder_deliveries', {
  id: uuid('id').primaryKey().default(sql`gen_random_uuid()`),
  deviceId: uuid('device_id').notNull().references(() => reminderDevices.id, { onDelete: 'cascade' }),
  taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'cascade' }),
  followupId: uuid('followup_id').references(() => lucidFollowups.id, { onDelete: 'cascade' }),
  occurrenceId: uuid('occurrence_id').references(() => taskOccurrences.id, { onDelete: 'cascade' }),
  /** Mentions have a task and notification. Webhook alerts have only a notification. */
  notificationId: uuid('notification_id').references(() => notifications.id, { onDelete: 'cascade' }),
  deliveryKey: varchar('delivery_key', { length: 150 }).notNull(),
  scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
  state: varchar('state', { length: 16 }).notNull().default('pending'),
  attempts: integer('attempts').notNull().default(0),
  nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
  leaseUntil: timestamp('lease_until', { withTimezone: true }),
  ticketId: varchar('ticket_id', { length: 200 }),
  tokenUsed: varchar('token_used', { length: 200 }),
  sentAt: timestamp('sent_at', { withTimezone: true }),
  receiptStatus: varchar('receipt_status', { length: 30 }),
  receiptCheckedAt: timestamp('receipt_checked_at', { withTimezone: true }),
  lastError: varchar('last_error', { length: 200 }),
}, (table) => [
  check('reminder_deliveries_target', sql`(${table.taskId} IS NOT NULL AND ${table.followupId} IS NULL) OR
    (${table.taskId} IS NULL AND ${table.occurrenceId} IS NULL AND num_nonnulls(${table.followupId}, ${table.notificationId}) = 1)`),
  unique('reminder_deliveries_device_key').on(table.deviceId, table.deliveryKey),
  index('reminder_deliveries_queue_idx').on(table.state, table.nextAttemptAt),
]);
