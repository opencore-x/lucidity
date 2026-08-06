import { Hono } from 'hono';
import { uuidv7 } from 'uuidv7';
import { randomBytes } from 'node:crypto';
import { db } from '../lib/db.js';
import {
  organizations,
  organizationMembers,
  projects,
  users,
  eq,
  and,
  or,
  inArray,
  isNull,
  sql,
} from '@lucidity/db';
import {
  CreateOrganizationSchema,
  UpdateOrganizationSchema,
  InviteOrganizationMemberSchema,
  UpdateOrganizationMemberSchema,
  classifyInvitee,
  normalizeOrgSlug,
  isReservedOrgSlug,
  ORG_SLUG_MAX_LENGTH,
  type OrgRole,
} from '@lucidity/shared';
import { getCurrentUser } from '../lib/auth.js';
import { assertOrgRole, orgRoleFor } from '../lib/authz.js';
import { forbiddenError, notFoundError } from '../lib/errors.js';

const router = new Hono();

/**
 * Pick a free slug near `desired`. Collisions get -2, -3, … rather than an error,
 * because the slug is derived from the company name and a second "Acme" should
 * not be a dead end in a signup flow.
 */
async function reserveSlug(desired: string): Promise<string> {
  const base = desired || 'org';
  for (let n = 1; n < 50; n++) {
    const candidate =
      n === 1 ? base : `${base.slice(0, ORG_SLUG_MAX_LENGTH - 4)}-${n}`;
    if (isReservedOrgSlug(candidate)) continue;
    const [taken] = await db
      .select({ id: organizations.id })
      .from(organizations)
      .where(sql`lower(${organizations.slug}) = ${candidate}`);
    if (!taken) return candidate;
  }
  // 50 collisions on one name is not a real user, it's a script.
  throw forbiddenError('Could not find a free name, try a different one');
}

/** A bearer credential for joining, so it wants real entropy, not a uuid. */
function newInviteToken(): string {
  return randomBytes(24).toString('base64url');
}

// POST /api/organizations { name, slug? }
router.post('/', async (c) => {
  const user = await getCurrentUser(c);
  const parsed = CreateOrganizationSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  // Derive from the name when not given — the create form asks one question.
  const slug = await reserveSlug(parsed.data.slug ?? normalizeOrgSlug(parsed.data.name));

  const id = uuidv7();
  const [org] = await db
    .insert(organizations)
    .values({
      id,
      name: parsed.data.name,
      slug,
      createdBy: user.id,
      inviteToken: newInviteToken(),
    })
    .returning();

  await db.insert(organizationMembers).values({
    id: uuidv7(),
    organizationId: id,
    userId: user.id,
    role: 'owner',
  });

  return c.json({ ...org, viewerRole: 'owner' satisfies OrgRole }, 201);
});

// GET /api/organizations — the orgs the caller belongs to.
router.get('/', async (c) => {
  const user = await getCurrentUser(c);

  const rows = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      slug: organizations.slug,
      avatarUrl: organizations.avatarUrl,
      createdBy: organizations.createdBy,
      createdAt: organizations.createdAt,
      updatedAt: organizations.updatedAt,
      viewerRole: organizationMembers.role,
    })
    .from(organizationMembers)
    .innerJoin(organizations, eq(organizationMembers.organizationId, organizations.id))
    .where(
      and(eq(organizationMembers.userId, user.id), isNull(organizationMembers.suspendedAt)),
    );

  return c.json(rows);
});

// GET /api/organizations/:id
router.get('/:id', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  const role = await assertOrgRole(user.id, id, 'guest');

  const [org] = await db.select().from(organizations).where(eq(organizations.id, id));
  if (!org) throw notFoundError('Organization not found');

  // The invite token is a credential — admins only, never in a member's payload.
  const { inviteToken, settings, ...rest } = org;
  return c.json({
    ...rest,
    viewerRole: role,
    ...(role === 'owner' || role === 'admin' ? { inviteToken } : {}),
  });
});

// PATCH /api/organizations/:id { name?, avatarUrl? }
router.patch('/:id', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  await assertOrgRole(user.id, id, 'admin');

  const parsed = UpdateOrganizationSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const [org] = await db
    .update(organizations)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(organizations.id, id))
    .returning();

  return c.json(org);
});

// POST /api/organizations/:id/invite-link/reset — rotation IS revocation.
router.post('/:id/invite-link/reset', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  await assertOrgRole(user.id, id, 'admin');

  const [org] = await db
    .update(organizations)
    .set({ inviteToken: newInviteToken(), updatedAt: new Date() })
    .where(eq(organizations.id, id))
    .returning({ inviteToken: organizations.inviteToken });

  return c.json(org);
});

// GET /api/organizations/:id/members — no email, same reason as the project roster.
router.get('/:id/members', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  await assertOrgRole(user.id, id, 'guest');

  const members = await db
    .select({
      userId: organizationMembers.userId,
      role: organizationMembers.role,
      invitedBy: organizationMembers.invitedBy,
      suspendedAt: organizationMembers.suspendedAt,
      createdAt: organizationMembers.createdAt,
      name: users.name,
      avatarUrl: users.avatarUrl,
      handle: users.handle,
    })
    .from(organizationMembers)
    .innerJoin(users, eq(organizationMembers.userId, users.id))
    .where(eq(organizationMembers.organizationId, id));

  return c.json(members);
});

// POST /api/organizations/:id/members { identifier, role }
// Adds an EXISTING user by @handle or email. Reaching someone who hasn't signed
// up yet is the invitations work, not this.
router.post('/:id/members', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  await assertOrgRole(user.id, id, 'admin');

  const parsed = InviteOrganizationMemberSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const classified = classifyInvitee(parsed.data.identifier);
  if (!classified) return c.json({ error: 'Not a valid @handle or email' }, 400);

  const [invitee] =
    classified.kind === 'handle'
      ? await db
          .select()
          .from(users)
          .where(sql`lower(${users.handle}) = ${classified.handle}`)
      : await db.select().from(users).where(eq(users.email, classified.email));

  if (!invitee) {
    return c.json(
      {
        error:
          classified.kind === 'handle'
            ? 'No user with that handle'
            : 'No user with that email',
      },
      404,
    );
  }

  const [existing] = await db
    .select({ id: organizationMembers.id })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, id),
        eq(organizationMembers.userId, invitee.id),
      ),
    );
  if (existing) return c.json({ error: 'Already a member' }, 409);

  const [member] = await db
    .insert(organizationMembers)
    .values({
      id: uuidv7(),
      organizationId: id,
      userId: invitee.id,
      role: parsed.data.role,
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

/**
 * Guards the two ways an org can lose its last owner: demoting them, or removing
 * them. Either would leave nobody able to administer it or transfer it away.
 */
async function assertNotLastOwner(organizationId: string, userId: string): Promise<void> {
  const [target] = await db
    .select({ role: organizationMembers.role })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, organizationId),
        eq(organizationMembers.userId, userId),
      ),
    );
  if (target?.role !== 'owner') return;

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, organizationId),
        eq(organizationMembers.role, 'owner'),
        isNull(organizationMembers.suspendedAt),
      ),
    );

  if (count <= 1) {
    throw forbiddenError('Make someone else an owner first');
  }
}

// PATCH /api/organizations/:id/members/:userId { role }
router.patch('/:id/members/:userId', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  const targetId = c.req.param('userId');
  const actorRole = await assertOrgRole(user.id, id, 'admin');

  const parsed = UpdateOrganizationMemberSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  // Only an owner may mint another owner, or an admin could promote themselves.
  if (parsed.data.role === 'owner' && actorRole !== 'owner') {
    throw forbiddenError('Only an owner can make someone else an owner');
  }
  if (parsed.data.role !== 'owner') await assertNotLastOwner(id, targetId);

  const [member] = await db
    .update(organizationMembers)
    .set({ role: parsed.data.role })
    .where(
      and(
        eq(organizationMembers.organizationId, id),
        eq(organizationMembers.userId, targetId),
      ),
    )
    .returning();

  if (!member) throw notFoundError('Not a member of this organization');
  return c.json(member);
});

// DELETE /api/organizations/:id/members/:userId
router.delete('/:id/members/:userId', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  const targetId = c.req.param('userId');
  await assertOrgRole(user.id, id, 'admin');
  await assertNotLastOwner(id, targetId);

  await db
    .delete(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, id),
        eq(organizationMembers.userId, targetId),
      ),
    );

  return c.body(null, 204);
});

// POST /api/organizations/:id/leave
router.post('/:id/leave', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  await assertOrgRole(user.id, id, 'guest');
  await assertNotLastOwner(id, user.id);

  await db
    .delete(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, id),
        eq(organizationMembers.userId, user.id),
      ),
    );

  return c.body(null, 204);
});

export default router;
