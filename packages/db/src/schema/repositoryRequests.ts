import { pgTable, uuid, text, timestamp, jsonb, boolean, index, uniqueIndex, check } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { users } from './users.js';
import { projects } from './projects.js';

export const repositoryDestinations = pgTable('repository_destinations', {
  id: uuid('id').primaryKey(), ownerId: uuid('owner_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  projectId: uuid('project_id').notNull().references(() => projects.id, { onDelete: 'cascade' }),
  computerId: text('computer_id').notNull(), repoId: text('repo_id').notNull(), enabled: boolean('enabled').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [uniqueIndex('repository_destinations_scope').on(t.ownerId, t.projectId, t.computerId, t.repoId)]);

export const repositoryRequests = pgTable('repository_requests', {
  id: uuid('id').primaryKey(), destinationId: uuid('destination_id').notNull().references(() => repositoryDestinations.id, { onDelete: 'cascade' }),
  senderId: uuid('sender_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  recipientId: uuid('recipient_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  prompt: text('prompt').notNull(), digest: text('digest').notNull(), status: text('status').notNull().default('pending'),
  images: jsonb('images').$type<Array<{ name?: string; caption?: string; mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'; sha256: string }>>().notNull().default([]),
  target: jsonb('target').$type<{ workerId?: string; mode: 'in-place' | 'worktree'; conversationRevision: string; expectedBranch: string }>(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, t => [index('repository_requests_recipient').on(t.recipientId, t.status), index('repository_requests_sender').on(t.senderId, t.createdAt),
  check('repository_requests_status', sql`${t.status} IN ('pending', 'approved', 'delivering', 'queued', 'delivered', 'declined', 'cancelled', 'unavailable')`),
  check('repository_requests_approval', sql`${t.status} NOT IN ('approved', 'delivering', 'queued', 'delivered') OR ${t.target} IS NOT NULL`),
]);

// Kept out of inbox/delivery listings. Only the request's participants may retrieve bytes.
export const repositoryRequestImages = pgTable('repository_request_images', {
  requestId: uuid('request_id').primaryKey().references(() => repositoryRequests.id, { onDelete: 'cascade' }),
  payload: jsonb('payload').$type<Array<{ name?: string; caption?: string; mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'; dataBase64: string }>>().notNull(),
});
