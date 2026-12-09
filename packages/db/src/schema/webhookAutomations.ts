import { boolean, pgTable, primaryKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { users } from './users.js';

export const webhookAutomations = pgTable('webhook_automations', {
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  eventType: text('event_type').notNull(),
  message: text('message').notNull(),
  push: boolean('push').notNull().default(false),
  enabled: boolean('enabled').notNull().default(false),
  encryptedSecret: text('encrypted_secret'),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  lastDeliveryAt: timestamp('last_delivery_at', { withTimezone: true }),
}, (table) => [unique('webhook_automations_user_name').on(table.userId, table.name)]);

export const webhookReceipts = pgTable('webhook_receipts', {
  automationId: uuid('automation_id').notNull().references(() => webhookAutomations.id, { onDelete: 'cascade' }),
  // Hash the delivery ID. Payloads and header values never enter the feed or its history.
  deliveryHash: text('delivery_hash').notNull(),
}, (table) => [primaryKey({ columns: [table.automationId, table.deliveryHash] })]);
