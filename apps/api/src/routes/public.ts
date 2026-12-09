import { Hono } from 'hono';
import { db } from '../lib/db.js';
import { eq, and, projects, tasks, invitations, organizations, users } from '@lucidity/db';
import { taskPrivacyCondition } from '../lib/authz.js';
import { findOrgByJoinToken } from '../lib/orgJoinLink.js';

/**
 * Unauthenticated read-only access to PUBLIC projects (visibility = 'public').
 * These routes never call getCurrentUser, so anyone with the link can read them —
 * that's the whole point of a public share link. A project that isn't public (or
 * doesn't exist) returns 404 indistinguishably, so private/shared ids aren't
 * probeable. Revocation is simply setting the project back to private.
 */
const router = new Hono();

router.get('/projects/:id', async (c) => {
  const id = c.req.param('id');

  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.visibility, 'public')));

  if (!project) return c.json({ error: 'Not found' }, 404);

  const projectTasks = await db.select().from(tasks)
    .where(and(eq(tasks.projectId, id), taskPrivacyCondition(null)));

  return c.json({ project, tasks: projectTasks });
});

/**
 * GET /api/public/invitations/:token — what an invite link leads to, before signing in.
 *
 * Unauthenticated on purpose: this is the page someone lands on from an email, and
 * they have no account yet — that is the entire situation invitations exist for.
 * Asking them to sign in to find out what they have been invited to is the loop
 * this breaks.
 *
 * Returns the org, who invited them, the address it was sent to and the state, so a
 * logged-out page can say "Ankit invited you to Neucleosoft" rather than "invalid
 * token". An unknown, revoked or expired token is 404 either way — the difference
 * matters to the recipient but not enough to let someone enumerate tokens.
 */
router.get('/invitations/:token', async (c) => {
  const token = c.req.param('token');

  const [row] = await db
    .select({
      invitation: invitations,
      orgName: organizations.name,
      orgHandle: organizations.handle,
      orgAvatarUrl: organizations.avatarUrl,
      inviterName: users.name,
    })
    .from(invitations)
    .innerJoin(organizations, eq(organizations.id, invitations.organizationId))
    .leftJoin(users, eq(users.id, invitations.invitedBy))
    .where(eq(invitations.token, token));

  if (!row || row.invitation.revokedAt) return c.json({ error: 'Not found' }, 404);

  const status = row.invitation.acceptedAt
    ? 'accepted'
    : row.invitation.expiresAt.getTime() < Date.now()
      ? 'expired'
      : 'pending';

  return c.json({
    status,
    email: row.invitation.email,
    role: row.invitation.role,
    expiresAt: row.invitation.expiresAt,
    organization: {
      id: row.invitation.organizationId,
      name: row.orgName,
      handle: row.orgHandle,
      avatarUrl: row.orgAvatarUrl,
    },
    invitedBy: row.inviterName,
    invitedByUserId: row.invitation.invitedBy,
  });
});

/**
 * GET /api/public/join/:token — what an organization's join link leads to, before
 * signing in. The link is forwarded freely, so this says which organization it is
 * and what following it does, and nothing about who is in it.
 */
router.get('/join/:token', async (c) => {
  const link = await findOrgByJoinToken(c.req.param('token'));
  if (!link) return c.json({ error: 'Not found' }, 404);

  return c.json({
    name: link.org.name,
    handle: link.org.handle,
    avatarUrl: link.org.avatarUrl,
    joinMode: link.mode,
  });
});

export default router;
