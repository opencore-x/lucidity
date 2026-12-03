import { boolean, check, pgTable, text, timestamp, varchar } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

// A request for an invitation, not an account or a verified tester enrollment.
export const earlyPreviewRequests = pgTable('early_preview_requests', {
  email: varchar('email', { length: 254 }).primaryKey(),
  platforms: text('platforms').array().notNull(),
  consentVersion: text('consent_version').notNull(),
  willingToTest: boolean('willing_to_test').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [check('early_preview_platforms', sql`cardinality(${table.platforms}) BETWEEN 1 AND 4 AND ${table.platforms} <@ ARRAY['iOS', 'iPadOS', 'Android', 'watchOS']::text[]`)]);
