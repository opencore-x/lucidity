import { Hono } from 'hono';
import { z } from 'zod';
import { uuidv7 } from 'uuidv7';
import { db } from '../lib/db.js';
import { projectMembers, users, eq, and, sql } from '@lucidity/db';
import {
  MEMBER_ACCESS_VALUES,
  InviteProjectMemberSchema,
  classifyInvitee,
} from '@lucidity/shared';
import { getCurrentUser } from '../lib/auth.js';
import {
  assertProjectMembership,
  assertProjectOwner,
  holdsAsCreator,
  orgRoleFor,
  removedFromOrg,
} from '../lib/authz.js';

const router = new Hono();

// Invites an EXISTING user by @handle or email; default access lets a collaborator work
// the project immediately. Pending invites for people without an account yet are #359.
const InviteSchema = InviteProjectMemberSchema;

const UpdateAccessSchema = z.object({
  access: z.enum(MEMBER_ACCESS_VALUES),
});

// GET /api/projects/:id/members — the roster is for people ON the project.
// Gating this on read access would have leaked it (and every member's email) to
// every signed-in user for any project set to `visibility: 'public'`, which is
// the same guard rail users.ts:98 already draws around email.
router.get('/:id/members', async (c) => {
  const user = await getCurrentUser(c);
  const projectId = c.req.param('id');
  await assertProjectMembership(user.id, projectId);

  const members = await db
    .select({
      userId: projectMembers.userId,
      access: projectMembers.access,
      invitedBy: projectMembers.invitedBy,
      createdAt: projectMembers.createdAt,
      name: users.name,
      avatarUrl: users.avatarUrl,
      handle: users.handle,
    })
    .from(projectMembers)
    .innerJoin(users, eq(projectMembers.userId, users.id))
    .where(eq(projectMembers.projectId, projectId));

  return c.json(members);
});

// POST /api/projects/:id/members { identifier, access } — owner-only. `identifier` is an
// @handle or an email; see classifyInvitee for why both are accepted.
router.post('/:id/members', async (c) => {
  const user = await getCurrentUser(c);
  const projectId = c.req.param('id');
  const project = await assertProjectOwner(user.id, projectId);

  const body = await c.req.json();
  const parsed = InviteSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  // Same classifier the client uses, so the two can't disagree about what was typed.
  const who = classifyInvitee(parsed.data.identifier);
  if (!who) {
    return c.json({ error: 'Enter an @handle or an email address' }, 400);
  }

  const [invitee] = await db
    .select()
    .from(users)
    .where(
      who.kind === 'handle'
        ? sql`lower(${users.handle}) = ${who.handle}`
        : eq(users.email, who.email),
    );
  if (!invitee) {
    // Name what was actually looked for — "no user with that email" when the person typed
    // a handle sent one session hunting the wrong thing.
    return c.json(
      {
        error:
          who.kind === 'handle'
            ? `No one is using @${who.handle}`
            : 'No user with that email',
      },
      404,
    );
  }

  // A per-project row would grant nothing, so say so instead of reporting success.
  if (await removedFromOrg(invitee.id, project.organizationId)) {
    return c.json(
      { error: 'That person was removed from this organization. Restore them there first.' },
      409,
    );
  }

  // A creator who has since left the org can be added back like anyone outside it.
  if (holdsAsCreator(invitee.id, project, await orgRoleFor(invitee.id, project.organizationId))) {
    return c.json({ error: 'The owner already has full access' }, 400);
  }

  const [existing] = await db
    .select()
    .from(projectMembers)
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(projectMembers.userId, invitee.id),
      ),
    );
  if (existing) return c.json({ error: 'User is already a member' }, 409);

  const [member] = await db
    .insert(projectMembers)
    .values({
      id: uuidv7(),
      projectId,
      userId: invitee.id,
      access: parsed.data.access,
      invitedBy: user.id,
    })
    .returning();

  return c.json(
    {
      ...member,
      name: invitee.name,
      avatarUrl: invitee.avatarUrl,
      handle: invitee.handle,
    },
    201,
  );
});

// PATCH /api/projects/:id/members/:userId { access } — owner-only.
router.patch('/:id/members/:userId', async (c) => {
  const user = await getCurrentUser(c);
  const projectId = c.req.param('id');
  const memberUserId = c.req.param('userId');
  await assertProjectOwner(user.id, projectId);

  const body = await c.req.json();
  const parsed = UpdateAccessSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const [updated] = await db
    .update(projectMembers)
    .set({ access: parsed.data.access })
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(projectMembers.userId, memberUserId),
      ),
    )
    .returning();

  if (!updated) return c.json({ error: 'Member not found' }, 404);
  return c.json(updated);
});

// DELETE /api/projects/:id/members/:userId — owner-only.
router.delete('/:id/members/:userId', async (c) => {
  const user = await getCurrentUser(c);
  const projectId = c.req.param('id');
  const memberUserId = c.req.param('userId');
  await assertProjectOwner(user.id, projectId);

  const [deleted] = await db
    .delete(projectMembers)
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        eq(projectMembers.userId, memberUserId),
      ),
    )
    .returning();

  if (!deleted) return c.json({ error: 'Member not found' }, 404);
  return c.body(null, 204);
});

export default router;
