import { users, organizations, projects, tasks, requests, comments, notifications, taskEvents, conversations, conversationParticipants, eq, and } from '@lucidity/db';
import type { ContentReportTarget, ContentReportPreview } from '@lucidity/shared';
import { db } from './db.js';
import { assertProjectAccess, assertTaskAccess } from './authz.js';
import { AppError, notFoundError } from './errors.js';

// Evidence is an explicit allowlist, never a serialized database row. In particular,
// profiles omit email/Clerk IDs and organizations omit reusable invitation secrets.
export async function contentReportPreview(viewer: string, target: ContentReportTarget): Promise<ContentReportPreview> {
  const id = target.contentId;
  try {
    switch (target.contentType) {
      case 'profile': {
        const [row] = await db.select({ name: users.name, handle: users.handle, bio: users.bio, avatarUrl: users.avatarUrl })
          .from(users).where(eq(users.id, id));
        if (!row?.handle || id === viewer) break;
        return { userId: id, evidence: JSON.stringify(row) };
      }
      case 'organization': {
        const [row] = await db.select({ name: organizations.name, handle: organizations.handle, description: organizations.description, avatarUrl: organizations.avatarUrl })
          .from(organizations).where(eq(organizations.id, id));
        if (!row) break;
        // These same fields are public to signed-in users on the org profile.
        // The founder is not necessarily the person who edited them.
        return { userId: null, evidence: JSON.stringify(row) };
      }
      case 'project': {
        await assertProjectAccess(viewer, id, 'read');
        const [row] = await db.select({ name: projects.name, description: projects.description, key: projects.key })
          .from(projects).where(eq(projects.id, id));
        if (!row) break;
        return { userId: null, evidence: JSON.stringify(row) };
      }
      case 'task': {
        const [row] = await db.select().from(tasks).where(eq(tasks.id, id));
        if (!row) break;
        await assertTaskAccess(viewer, row, 'read');
        const [request] = await db.select({ notes: requests.notes }).from(requests).where(eq(requests.taskId, id));
        return { userId: null, evidence: JSON.stringify({ title: row.title, description: row.description, ...(request ? { requestNotes: request.notes } : {}) }) };
      }
      case 'comment': {
        const [row] = await db.select().from(comments).where(eq(comments.id, id));
        if (!row) break;
        const [task] = await db.select().from(tasks).where(eq(tasks.id, row.taskId));
        if (!task) break;
        await assertTaskAccess(viewer, task, 'read');
        return { userId: row.userId, evidence: row.content };
      }
      case 'task_event': {
        const [row] = await db.select().from(taskEvents).where(eq(taskEvents.id, id));
        if (!row) break;
        const [task] = await db.select().from(tasks).where(eq(tasks.id, row.taskId));
        if (!task) break;
        await assertTaskAccess(viewer, task, 'read');
        return { userId: null, evidence: JSON.stringify({ type: row.type, changes: row.changes }) };
      }
      case 'standup': {
        const [row] = await db.select({ title: conversations.title }).from(conversations)
          .innerJoin(conversationParticipants, eq(conversationParticipants.conversationId, conversations.id))
          .where(and(eq(conversations.id, id), eq(conversations.kind, 'standup'), eq(conversationParticipants.userId, viewer)));
        if (!row) break;
        return { userId: null, evidence: JSON.stringify(row) };
      }
      case 'notification': {
        const [row] = await db.select().from(notifications).where(eq(notifications.id, id));
        if (!row || row.userId !== viewer) break;
        return { userId: row.actorId, evidence: row.summary };
      }
    }
  } catch (error) {
    // Avoid confirming private targets to someone probing identifiers.
    if (!(error instanceof AppError) || ![403, 404].includes(error.statusCode)) throw error;
  }
  throw notFoundError('Content not found or no longer available.');
}

// Remove only the reported surface, preserving collaborators' tasks and membership.
// Shared editable objects have no reliable last-author attribution: never restrict
// their creator simply because someone else edited the object.
export async function removeReportedContent(report: { contentType: string; contentId: string | null; reportedUserId: string | null }) {
  const id = report.contentId;
  const updatedAt = new Date();
  switch (report.contentType) {
    case 'profile':
      if (report.reportedUserId) await db.update(users).set({ name: 'Profile removed after review', handle: null, bio: null, avatarUrl: null, updatedAt }).where(eq(users.id, report.reportedUserId));
      return;
    case 'organization':
      if (id) await db.update(organizations).set({ name: 'Organization removed after review', handle: `removed-${id}`, description: null, avatarUrl: null, updatedAt }).where(eq(organizations.id, id));
      return;
    case 'project':
      if (id) await db.update(projects).set({ name: 'Project removed after review', description: null, key: null, previousKeys: [], updatedAt }).where(eq(projects.id, id));
      return;
    case 'task':
      if (id) await db.update(tasks).set({ title: 'Task content removed after review', description: null, updatedAt }).where(eq(tasks.id, id));
      if (id) await db.update(requests).set({ notes: null, updatedAt }).where(eq(requests.taskId, id));
      return;
    case 'comment':
      if (id) await db.update(comments).set({ content: 'Comment removed after review.', updatedAt }).where(eq(comments.id, id));
      return;
    case 'task_event':
      if (id) await db.update(taskEvents).set({ changes: [] }).where(eq(taskEvents.id, id));
      return;
    case 'standup':
      if (id) await db.update(conversations).set({ title: 'Standup removed after review' }).where(eq(conversations.id, id));
      return;
    case 'notification':
      if (id) await db.update(notifications).set({ summary: 'Activity removed after review.' }).where(eq(notifications.id, id));
      return;
    default: throw new Error('Unsupported report target');
  }
}
