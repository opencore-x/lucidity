import { Hono } from 'hono';
import { uuidv7 } from 'uuidv7';
import { randomBytes } from 'node:crypto';
import { db } from '../lib/db.js';
import { taskActor, withTaskActor } from '../lib/taskActivity.js';
import {
  organizations,
  organizationMembers,
  organizationDomains,
  membershipRequests,
  invitations,
  projectMembers,
  projects,
  tasks,
  users,
  eq,
  ne,
  and,
  inArray,
  isNull,
  isNotNull,
  desc,
  sql,
} from '@lucidity/db';
import {
  CreateOrganizationSchema,
  UpdateOrganizationSchema,
  UpdateOrganizationSettingsSchema,
  InviteOrganizationMemberSchema,
  UpdateOrganizationMemberSchema,
  CreateInvitationSchema,
  classifyInvitee,
  CreateOrganizationDomainSchema,
  normalizeOrgHandle,
  isReservedOrgHandle,
  ORG_HANDLE_MAX_LENGTH,
  ORG_CAPABILITY_DEFAULTS,
  ORG_ROLE_RANK,
  orgCapabilityAllows,
  type OrgCapability,
  type OrgRole,
} from '@lucidity/shared';
import { getCurrentUser } from '../lib/auth.js';
import { assertOrgRole, orgRoleFor, removedFromOrg } from '../lib/authz.js';
import { findOrgByJoinToken } from '../lib/orgJoinLink.js';
import { forbiddenError, notFoundError } from '../lib/errors.js';
import { emailConfigured, sendEmail, APP_URL } from '../lib/email.js';
import { consumeRateLimit } from '../lib/rateLimit.js';

const router = new Hono();

/**
 * Domains nobody may claim, because doing so would hand an org every user on
 * that provider. Not exhaustive and doesn't need to be — the real guard is that
 * a domain only counts once verified.
 */
const FREE_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'yahoo.com',
  'yahoo.co.in',
  'icloud.com',
  'me.com',
  'proton.me',
  'protonmail.com',
  'aol.com',
  'gmx.com',
  'mail.com',
  'zoho.com',
  'rediffmail.com',
]);

/**
 * Is this handle already taken, by an organization OR by a person?
 *
 * One namespace: lucidity.my/<handle> has to resolve to exactly one thing, so an
 * org can't claim a name a user holds and vice versa. No single UNIQUE index can
 * span two tables, so this check is the enforcement and it has to be used by
 * both sides — see users.ts for the mirror.
 */
export async function handleTaken(candidate: string): Promise<boolean> {
  const [org] = await db
    .select({ id: organizations.id })
    .from(organizations)
    .where(sql`lower(${organizations.handle}) = ${candidate}`);
  if (org) return true;

  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.handle}) = ${candidate}`);
  return Boolean(user);
}

/**
 * Pick a free handle near `desired`. Collisions get -2, -3, … rather than an
 * error, because the handle is derived from the company name and a second "Acme"
 * should not be a dead end in a signup flow.
 */
async function reserveHandle(desired: string): Promise<string> {
  const base = desired || 'org';
  for (let n = 1; n < 50; n++) {
    const candidate =
      n === 1 ? base : `${base.slice(0, ORG_HANDLE_MAX_LENGTH - 4)}-${n}`;
    if (isReservedOrgHandle(candidate)) continue;
    if (!(await handleTaken(candidate))) return candidate;
  }
  // 50 collisions on one name is not a real user, it's a script.
  throw forbiddenError('Could not find a free name, try a different one');
}

/**
 * Gate on the org's capability map rather than a hardcoded role, so an admin can
 * open a capability up (or lock it down) without a deploy.
 */
async function assertCapability(
  userId: string,
  organizationId: string,
  capability: OrgCapability,
): Promise<OrgRole> {
  const role = await assertOrgRole(userId, organizationId, 'guest');
  const [org] = await db
    .select({ settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, organizationId));
  if (!orgCapabilityAllows(org?.settings, capability, role)) {
    throw forbiddenError('You do not have permission to do that');
  }
  return role;
}

/** A bearer credential for joining, so it wants real entropy, not a uuid. */
function newInviteToken(): string {
  return randomBytes(24).toString('base64url');
}

/** Invitation capability never grants permission to mint a higher role. */
function assertCanGrantRole(actorRole: OrgRole, role: OrgRole): void {
  if (ORG_ROLE_RANK[role] > ORG_ROLE_RANK[actorRole]) {
    throw forbiddenError('You cannot grant a role higher than your own');
  }
}

// POST /api/organizations { name, handle? }
router.post('/', async (c) => {
  const user = await getCurrentUser(c);
  const parsed = CreateOrganizationSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  // Derive from the name when not given — the create form asks one question.
  const handle = await reserveHandle(parsed.data.handle ?? normalizeOrgHandle(parsed.data.name));

  const id = uuidv7();
  const [org] = await db
    .insert(organizations)
    .values({
      id,
      name: parsed.data.name,
      handle,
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
      handle: organizations.handle,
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

/** Members counted for display — suspended people aren't in the room any more. */
async function memberCount(organizationId: string): Promise<number> {
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, organizationId),
        isNull(organizationMembers.suspendedAt),
      ),
    );
  return count;
}

const ACCESS_REMOVED = 'Your access to this organization was removed. Ask an admin there.';

/**
 * Put someone into an org, or into the queue, depending on how that route is
 * configured. Returns what actually happened so the client can say either
 * "you're in" or "we've asked".
 */
async function joinOrRequest(
  organizationId: string,
  userId: string,
  mode: 'auto_join' | 'request',
  source: 'link' | 'domain',
): Promise<{ status: 'joined' | 'requested' | 'already_member' }> {
  const [existing] = await db
    .select({ suspendedAt: organizationMembers.suspendedAt })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, organizationId),
        eq(organizationMembers.userId, userId),
      ),
    );
  // A link or a matching domain doesn't undo an admin's removal. The row survives
  // suspension, so without this the insert below does nothing and we report success.
  if (existing?.suspendedAt) throw forbiddenError(ACCESS_REMOVED);
  if (existing) return { status: 'already_member' };

  if (mode === 'auto_join') {
    await db
      .insert(organizationMembers)
      .values({ id: uuidv7(), organizationId, userId, role: 'member' })
      .onConflictDoNothing();
    return { status: 'joined' };
  }

  await db
    .insert(membershipRequests)
    .values({ id: uuidv7(), organizationId, userId, source })
    .onConflictDoNothing();
  return { status: 'requested' };
}

// GET /api/organizations/discover — orgs whose verified domain matches my email.
//
// This is the screen that makes onboarding self-serve: sign up with a work
// address and the place you belong is already on screen. Registered before /:id
// so 'discover' isn't parsed as an id.
router.get('/discover', async (c) => {
  const user = await getCurrentUser(c);
  const domain = user.email.split('@')[1]?.toLowerCase();
  if (!domain) return c.json([]);

  const rows = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      handle: organizations.handle,
      avatarUrl: organizations.avatarUrl,
      enrollmentMode: organizationDomains.enrollmentMode,
    })
    .from(organizationDomains)
    .innerJoin(organizations, eq(organizationDomains.organizationId, organizations.id))
    .where(
      and(
        eq(organizationDomains.domain, domain),
        isNotNull(organizationDomains.verifiedAt),
      ),
    );

  const previews = [];
  for (const row of rows) {
    // Don't offer somewhere they're already in.
    if (await orgRoleFor(user.id, row.id)) continue;
    const [pending] = await db
      .select({ id: membershipRequests.id })
      .from(membershipRequests)
      .where(
        and(
          eq(membershipRequests.organizationId, row.id),
          eq(membershipRequests.userId, user.id),
        ),
      );
    previews.push({
      id: row.id,
      name: row.name,
      handle: row.handle,
      avatarUrl: row.avatarUrl,
      memberCount: await memberCount(row.id),
      joinMode: row.enrollmentMode,
      requestPending: Boolean(pending),
    });
  }

  return c.json(previews);
});

/**
 * GET /api/organizations/by-handle/:handle — the org's profile.
 *
 * The GitHub-shaped page: who they are, how many people, and what they're
 * working on. Readable by anyone signed in, because a handle is a public
 * identifier — but what it SHOWS depends on whether you're in it. A member sees
 * every project; everyone else sees only the public ones, which is usually none.
 * That way an org's existence isn't a secret while its work still is.
 */
router.get('/by-handle/:handle', async (c) => {
  const user = await getCurrentUser(c);
  const handle = normalizeOrgHandle(c.req.param('handle'));

  const [org] = await db
    .select()
    .from(organizations)
    .where(sql`lower(${organizations.handle}) = ${handle}`);
  if (!org) throw notFoundError('Organization not found');

  const viewerRole = await orgRoleFor(user.id, org.id);
  const isMember = viewerRole !== null && viewerRole !== 'guest';

  const visibleProjects = await db
    .select({
      id: projects.id,
      name: projects.name,
      color: projects.color,
      description: projects.description,
      visibility: projects.visibility,
    })
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, org.id),
        eq(projects.isArchived, false),
        ...(isMember ? [] : [eq(projects.visibility, 'public')]),
      ),
    )
    .orderBy(projects.name);

  // Open task counts, so a project row says something. One grouped query rather
  // than one per project — an org with thirty projects shouldn't cost thirty
  // round trips on a page that's mostly a header.
  const counts = new Map<string, number>();
  if (visibleProjects.length > 0) {
    const rows = await db
      .select({ projectId: tasks.projectId, open: sql<number>`count(*)::int` })
      .from(tasks)
      .where(
        and(
          inArray(
            tasks.projectId,
            visibleProjects.map((p) => p.id),
          ),
          ne(tasks.status, 'completed'),
        isNull(tasks.deletedAt),
          isNull(tasks.parentTaskId),
        ),
      )
      .groupBy(tasks.projectId);
    for (const r of rows) if (r.projectId) counts.set(r.projectId, r.open);
  }

  // Names and roles disclose a person's affiliation. The public organization
  // page must not bypass the privacy boundary on individual profiles.
  const people =
    viewerRole === null
      ? []
      : await db
          .select({
            userId: organizationMembers.userId,
            role: organizationMembers.role,
            name: users.name,
            handle: users.handle,
            avatarUrl: users.avatarUrl,
          })
          .from(organizationMembers)
          .innerJoin(users, eq(organizationMembers.userId, users.id))
          .where(
            and(
              eq(organizationMembers.organizationId, org.id),
              isNull(organizationMembers.suspendedAt),
            ),
          );

  return c.json({
    id: org.id,
    name: org.name,
    handle: org.handle,
    avatarUrl: org.avatarUrl,
    description: org.description,
    createdAt: org.createdAt,
    viewerRole,
    memberCount: viewerRole === null ? await memberCount(org.id) : people.length,
    // Capped: a profile header wants a handful of faces, not a directory.
    members: people.slice(0, 12),
    projects: visibleProjects.map((p) => ({ ...p, openTasks: counts.get(p.id) ?? 0 })),
  });
});

/**
 * Invitations, for people who do not have an account yet.
 *
 * Distinct from the reusable join link above, which is a single URL anybody can use.
 * An invitation names one address, carries a role, expires, and can be revoked —
 * which is what you want for "add Priya as an admin" rather than "here is our link".
 */

/** Slack's expiry. Long enough to survive a holiday, short enough that a mailbox
 *  leaked last year is not a way in. */
const INVITE_TTL_DAYS = 30;

/**
 * Rate limits on sending. The endpoint puts mail from OUR domain into an address
 * the caller types, so it is an address-enumeration tool and a reputation risk
 * wearing a feature's clothes. Per inviter and per org, because one admin spraying
 * and one org spraying from several accounts are different failures.
 */
const INVITES_PER_INVITER_PER_DAY = 20;
const INVITES_PER_ORG_PER_DAY = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

// POST /api/organizations/:id/invitations — invite an email that has no account yet.
router.post('/:id/invitations', async (c) => {
  const user = await getCurrentUser(c);
  const organizationId = c.req.param('id');
  const actorRole = await assertOrgRole(user.id, organizationId, 'admin');

  const body = await c.req.json().catch(() => ({}));
  const parsed = CreateInvitationSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  assertCanGrantRole(actorRole, parsed.data.role);
  const email = parsed.data.email.trim().toLowerCase();

  // Already here? Say so first. It's true whether or not email is configured, and
  // "they are already a member" is a more useful answer than "email is not set up"
  // when both are. It also means a repeated mistake doesn't burn rate-limit budget.
  const [existingUser] = await db.select().from(users).where(eq(users.email, email));
  if (existingUser) {
    const role = await orgRoleFor(existingUser.id, organizationId);
    if (role) return c.json({ error: 'They are already in this organization' }, 409);
  }

  if (!emailConfigured()) {
    return c.json(
      { error: 'Email is not set up on this server', code: 'EMAIL_NOT_CONFIGURED' },
      503,
    );
  }

  if (
    !consumeRateLimit(`invite:user:${user.id}`, INVITES_PER_INVITER_PER_DAY, DAY_MS) ||
    !consumeRateLimit(`invite:org:${organizationId}`, INVITES_PER_ORG_PER_DAY, DAY_MS)
  ) {
    return c.json({ error: 'Too many invitations today', code: 'RATE_LIMITED' }, 429);
  }

  // One live invitation per address. Re-inviting replaces rather than stacks, so a
  // second nudge doesn't leave two valid tokens for one person.
  await db
    .update(invitations)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(invitations.organizationId, organizationId),
        eq(invitations.email, email),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
      ),
    );

  const token = newInviteToken();
  const [invitation] = await db
    .insert(invitations)
    .values({
      id: uuidv7(),
      organizationId,
      email,
      role: parsed.data.role ?? 'member',
      token,
      expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * DAY_MS),
      invitedBy: user.id,
    })
    .returning();

  const [org] = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, organizationId));

  const link = `${APP_URL}/invite/${token}`;
  const sent = await sendEmail({
    to: email,
    subject: `${user.name} invited you to ${org?.name ?? 'an organization'} on Lucidity`,
    text:
      `${user.name} added you to ${org?.name ?? 'their organization'} on Lucidity.\n\n` +
      `${link}\n\n` +
      `The link works for ${INVITE_TTL_DAYS} days. If you weren't expecting this, ignore it — ` +
      `nothing happens until you open it.`,
  });

  // The row stays either way. A send that failed is worth retrying against the same
  // invitation rather than minting a second token for the same person.
  return c.json(
    {
      ...invitation!,
      // Never echo the token to the inviter. They send it by mail; handing it back
      // would let an admin read a link addressed to somebody else.
      token: undefined,
      emailSent: sent.ok,
      emailError: sent.ok ? undefined : ('message' in sent ? sent.message : sent.reason),
    },
    201,
  );
});

// GET /api/organizations/:id/invitations — the ones still outstanding.
router.get('/:id/invitations', async (c) => {
  const user = await getCurrentUser(c);
  const organizationId = c.req.param('id');
  await assertOrgRole(user.id, organizationId, 'admin');

  const rows = await db
    .select({
      id: invitations.id,
      email: invitations.email,
      role: invitations.role,
      expiresAt: invitations.expiresAt,
      acceptedAt: invitations.acceptedAt,
      createdAt: invitations.createdAt,
      invitedByName: users.name,
    })
    .from(invitations)
    .leftJoin(users, eq(users.id, invitations.invitedBy))
    .where(
      and(eq(invitations.organizationId, organizationId), isNull(invitations.revokedAt)),
    )
    .orderBy(desc(invitations.id));

  return c.json(rows);
});

/**
 * DELETE /api/organizations/invitations/:id — revoke.
 *
 * An archive rather than a hard delete: "who invited this person, and when" should
 * survive somebody changing their mind.
 */
router.delete('/invitations/:id', async (c) => {
  const user = await getCurrentUser(c);
  const [invitation] = await db
    .select()
    .from(invitations)
    .where(eq(invitations.id, c.req.param('id')));
  if (!invitation) throw notFoundError('Invitation not found');

  await assertOrgRole(user.id, invitation.organizationId, 'admin');
  await db
    .update(invitations)
    .set({ revokedAt: new Date() })
    .where(eq(invitations.id, invitation.id));

  return c.body(null, 204);
});

/**
 * POST /api/organizations/invitations/:token/accept — take it.
 *
 * Authenticated: by now they have signed up, which is what the emailed link walked
 * them through. The invitation is not tied to the account that accepts it — someone
 * invited at work@ may well sign up with a personal address, and refusing that would
 * fail the exact case invitations exist for.
 */
router.post('/invitations/:token/accept', async (c) => {
  const user = await getCurrentUser(c);
  const [invitation] = await db
    .select()
    .from(invitations)
    .where(eq(invitations.token, c.req.param('token')));

  if (!invitation || invitation.revokedAt) throw notFoundError('Invitation not found');
  if (invitation.acceptedAt) {
    return c.json({ error: 'That invitation has already been used' }, 409);
  }
  if (invitation.expiresAt.getTime() < Date.now()) {
    return c.json({ error: 'That invitation has expired' }, 410);
  }

  // An emailed invitation doesn't undo an admin's removal either. Left pending, so
  // it still works once an admin restores them.
  if (await removedFromOrg(user.id, invitation.organizationId)) throw forbiddenError(ACCESS_REMOVED);

  const existing = await orgRoleFor(user.id, invitation.organizationId);
  if (!existing) {
    await db.insert(organizationMembers).values({
      id: uuidv7(),
      organizationId: invitation.organizationId,
      userId: user.id,
      role: invitation.role,
      invitedBy: invitation.invitedBy,
    });
  }

  // Settle the invitation last. If the membership insert threw, it stays pending and
  // the link still works — the reverse would burn the token with nothing to show.
  await db
    .update(invitations)
    .set({ acceptedAt: new Date(), acceptedBy: user.id })
    .where(eq(invitations.id, invitation.id));

  const [org] = await db
    .select({ id: organizations.id, name: organizations.name, handle: organizations.handle })
    .from(organizations)
    .where(eq(organizations.id, invitation.organizationId));

  return c.json({ organization: org, role: invitation.role });
});

// GET /api/organizations/join/:token — what a join link leads to, before you commit.
router.get('/join/:token', async (c) => {
  const user = await getCurrentUser(c);
  const link = await findOrgByJoinToken(c.req.param('token'));
  if (!link) throw notFoundError('That invite link is no longer valid');
  const { org, mode } = link;

  const [pending] = await db
    .select({ id: membershipRequests.id })
    .from(membershipRequests)
    .where(
      and(
        eq(membershipRequests.organizationId, org.id),
        eq(membershipRequests.userId, user.id),
      ),
    );

  return c.json({
    id: org.id,
    name: org.name,
    handle: org.handle,
    avatarUrl: org.avatarUrl,
    memberCount: await memberCount(org.id),
    joinMode: (await orgRoleFor(user.id, org.id)) ? 'invite_only' : mode,
    requestPending: Boolean(pending),
  });
});

// POST /api/organizations/join/:token — take the link.
//
// The route that works for everyone. Domain matching only reaches people whose
// email is on the company's domain, and plenty of a small company's staff use a
// personal address, so the link is what actually gets a team onboarded.
router.post('/join/:token', async (c) => {
  const user = await getCurrentUser(c);
  const link = await findOrgByJoinToken(c.req.param('token'));
  if (!link) throw notFoundError('That invite link is no longer valid');
  const { org, mode } = link;
  const result = await joinOrRequest(org.id, user.id, mode, 'link');

  return c.json({ ...result, organizationId: org.id, name: org.name });
});

// POST /api/organizations/:id/request — ask to join one found via /discover.
router.post('/:id/request', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  const domain = user.email.split('@')[1]?.toLowerCase();

  // Only reachable for an org that has verified this person's domain. Without
  // that check the endpoint would be a way to knock on any org's door by id.
  const [match] = await db
    .select({ enrollmentMode: organizationDomains.enrollmentMode })
    .from(organizationDomains)
    .where(
      and(
        eq(organizationDomains.organizationId, id),
        eq(organizationDomains.domain, domain ?? ''),
        isNotNull(organizationDomains.verifiedAt),
      ),
    );
  if (!match) throw notFoundError('Organization not found');

  const result = await joinOrRequest(id, user.id, match.enrollmentMode, 'domain');
  return c.json(result);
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
  await assertCapability(user.id, id, 'orgSettings');

  const parsed = UpdateOrganizationSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  // Renaming the handle moves the org's URL into a namespace it shares with
  // people, so it needs the same check claiming one did. Skipped when the handle
  // is unchanged, or an org could never save any other field.
  if (parsed.data.handle) {
    const [current] = await db
      .select({ handle: organizations.handle })
      .from(organizations)
      .where(eq(organizations.id, id));
    if (current && current.handle !== parsed.data.handle) {
      if (await handleTaken(parsed.data.handle)) {
        return c.json({ error: 'That handle is taken' }, 409);
      }
    }
  }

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
  await assertCapability(user.id, id, 'inviteLink');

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
  const actorRole = await assertCapability(user.id, id, 'invitations');

  const parsed = InviteOrganizationMemberSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  assertCanGrantRole(actorRole, parsed.data.role);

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
    // An email for someone who hasn't signed up is the case org invites exist for
    // (#391), and it needs a send. Say which of the two things is missing rather
    // than "no user with that email", which reads as "they don't exist" when it
    // actually means "we can't reach them yet".
    if (classified.kind === 'email' && !emailConfigured()) {
      return c.json(
        {
          error:
            'Inviting someone without an account needs email, which is not set up yet. ' +
            'They can join with the invite link in the meantime.',
          code: 'EMAIL_NOT_CONFIGURED',
        },
        503,
      );
    }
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

/**
 * Drop a membership for good, along with the per-project grants held in this org —
 * otherwise someone who left keeps whatever they had been added to by name.
 * Suspension keeps both, so that it can be undone.
 */
async function endMembership(organizationId: string, userId: string): Promise<void> {
  const membership = and(
    eq(organizationMembers.organizationId, organizationId),
    eq(organizationMembers.userId, userId),
  );
  // Someone never in the org was added to its projects deliberately, as an outsider.
  const [member] = await db
    .select({ id: organizationMembers.id })
    .from(organizationMembers)
    .where(membership);
  if (!member) return;

  // Grants first: a failure in between leaves a member with less, not an outsider with more.
  await db.delete(projectMembers).where(
    and(
      eq(projectMembers.userId, userId),
      inArray(
        projectMembers.projectId,
        db
          .select({ id: projects.id })
          .from(projects)
          .where(eq(projects.organizationId, organizationId)),
      ),
    ),
  );
  await db.delete(organizationMembers).where(membership);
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
  await endMembership(id, targetId);

  return c.body(null, 204);
});

// GET /api/organizations/:id/requests — who is waiting, with enough identity to decide.
router.get('/:id/requests', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  await assertOrgRole(user.id, id, 'admin');

  const rows = await db
    .select({
      id: membershipRequests.id,
      organizationId: membershipRequests.organizationId,
      userId: membershipRequests.userId,
      source: membershipRequests.source,
      createdAt: membershipRequests.createdAt,
      name: users.name,
      avatarUrl: users.avatarUrl,
      handle: users.handle,
    })
    .from(membershipRequests)
    .innerJoin(users, eq(membershipRequests.userId, users.id))
    .where(eq(membershipRequests.organizationId, id));

  return c.json(rows);
});

// POST /api/organizations/:id/requests/:userId/approve
router.post('/:id/requests/:userId/approve', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  const targetId = c.req.param('userId');
  await assertOrgRole(user.id, id, 'admin');

  const [request] = await db
    .select({ id: membershipRequests.id })
    .from(membershipRequests)
    .where(
      and(
        eq(membershipRequests.organizationId, id),
        eq(membershipRequests.userId, targetId),
      ),
    );
  if (!request) throw notFoundError('No pending request');

  const [member] = await db
    .insert(organizationMembers)
    .values({
      id: uuidv7(),
      organizationId: id,
      userId: targetId,
      role: 'member',
      invitedBy: user.id,
    })
    .onConflictDoNothing()
    .returning();

  // Approving consumes the request — that's why there is no status column.
  await db.delete(membershipRequests).where(eq(membershipRequests.id, request.id));

  return c.json(member ?? { alreadyMember: true }, 201);
});

// DELETE /api/organizations/:id/requests/:userId — decline, leaving no record.
router.delete('/:id/requests/:userId', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  const targetId = c.req.param('userId');
  await assertOrgRole(user.id, id, 'admin');

  await db
    .delete(membershipRequests)
    .where(
      and(
        eq(membershipRequests.organizationId, id),
        eq(membershipRequests.userId, targetId),
      ),
    );

  return c.body(null, 204);
});

// GET /api/organizations/:id/domains
router.get('/:id/domains', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  await assertOrgRole(user.id, id, 'admin');

  const rows = await db
    .select()
    .from(organizationDomains)
    .where(eq(organizationDomains.organizationId, id));
  return c.json(rows);
});

// POST /api/organizations/:id/domains { domain, enrollmentMode }
//
// Verified by affiliation, not ownership: the admin must already hold a verified
// address on the domain. Emailing a code to an arbitrary address on it is the
// next step and needs an email provider, which this repo doesn't have yet. DNS
// claiming is deliberately not built — it's a defensive enterprise feature
// (blocking shadow IT) rather than something that helps anyone get onboarded.
router.post('/:id/domains', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  await assertCapability(user.id, id, 'domainManagement');

  const parsed = CreateOrganizationDomainSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const { domain, enrollmentMode } = parsed.data;
  if (FREE_EMAIL_DOMAINS.has(domain)) {
    return c.json({ error: 'That is a public email provider, not a company domain' }, 400);
  }

  const ownDomain = user.email.split('@')[1]?.toLowerCase();
  const verifiedAt = ownDomain === domain ? new Date() : null;

  const [row] = await db
    .insert(organizationDomains)
    .values({ id: uuidv7(), organizationId: id, domain, enrollmentMode, verifiedAt })
    .onConflictDoNothing()
    .returning();

  if (!row) return c.json({ error: 'Already added' }, 409);
  return c.json(row, 201);
});

// DELETE /api/organizations/:id/domains/:domainId
router.delete('/:id/domains/:domainId', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  await assertOrgRole(user.id, id, 'admin');

  await db
    .delete(organizationDomains)
    .where(
      and(
        eq(organizationDomains.organizationId, id),
        eq(organizationDomains.id, c.req.param('domainId')),
      ),
    );

  return c.body(null, 204);
});

/** Open tasks in this org assigned to someone — what the suspend dialog needs. */
async function openWorkloadIn(organizationId: string, userId: string) {
  return db
    .select({ id: tasks.id, title: tasks.title })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(
      and(
        eq(projects.organizationId, organizationId),
        eq(tasks.assigneeId, userId),
        ne(tasks.status, 'completed'),
        isNull(tasks.deletedAt),
      ),
    );
}

// GET /api/organizations/:id/members/:userId/workload
router.get('/:id/members/:userId/workload', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  await assertOrgRole(user.id, id, 'admin');

  const open = await openWorkloadIn(id, c.req.param('userId'));
  return c.json({ openTasks: open.length, tasks: open.slice(0, 20) });
});

// POST /api/organizations/:id/members/:userId/suspend { reassignTo? }
//
// Suspend, never delete: attribution survives, the decision is reversible, and
// they drop off the seat count. Both Slack and Linear stop here and leave the
// person's open work assigned to a deactivated account forever — Linear's own
// docs say there's no way to hide them and no bulk reassign. So this takes the
// extra step and hands the work over in the same call.
//
// Note it does NOT touch their API key, and shouldn't: a `luc_` key is
// account-wide, not org-scoped, and someone leaving one company shouldn't lose
// their personal Lucidity. It doesn't need revoking either — org access is
// derived from membership rather than carried by the token, so suspending the
// membership cuts off the API-key path and the Clerk path at the same time.
router.post('/:id/members/:userId/suspend', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  const targetId = c.req.param('userId');
  const actorRole = await assertOrgRole(user.id, id, 'admin');

  const body = await c.req.json().catch(() => ({}));
  const reassignTo: string | null = body.reassignTo ?? null;

  const [target] = await db
    .select({ role: organizationMembers.role })
    .from(organizationMembers)
    .where(
      and(
        eq(organizationMembers.organizationId, id),
        eq(organizationMembers.userId, targetId),
      ),
    );
  if (!target) throw notFoundError('Not a member of this organization');
  if (target.role === 'owner' && actorRole !== 'owner') {
    throw forbiddenError('Only an owner can suspend an owner');
  }
  await assertNotLastOwner(id, targetId);

  if (reassignTo) {
    const recipient = await orgRoleFor(reassignTo, id);
    if (recipient === null || recipient === 'guest') {
      throw forbiddenError('Reassign to someone in the organization');
    }
  }

  const open = await openWorkloadIn(id, targetId);
  if (open.length > 0) {
    await withTaskActor(taskActor(c, user.id), (database) => database
      .update(tasks)
      .set({ assigneeId: reassignTo })
      .where(
        inArray(
          tasks.id,
          open.map((t) => t.id),
        ),
      ));
  }

  const [member] = await db
    .update(organizationMembers)
    .set({ suspendedAt: new Date() })
    .where(
      and(
        eq(organizationMembers.organizationId, id),
        eq(organizationMembers.userId, targetId),
      ),
    )
    .returning();

  return c.json({ ...member, reassigned: open.length });
});

// POST /api/organizations/:id/members/:userId/unsuspend
router.post('/:id/members/:userId/unsuspend', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  await assertOrgRole(user.id, id, 'admin');

  const [member] = await db
    .update(organizationMembers)
    .set({ suspendedAt: null })
    .where(
      and(
        eq(organizationMembers.organizationId, id),
        eq(organizationMembers.userId, c.req.param('userId')),
      ),
    )
    .returning();

  if (!member) throw notFoundError('Not a member of this organization');
  return c.json(member);
});

// GET /api/organizations/:id/settings — the capability map, with defaults filled in.
router.get('/:id/settings', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  await assertOrgRole(user.id, id, 'guest');

  const [org] = await db
    .select({ settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, id));
  const stored = (org?.settings ?? {}) as Record<string, unknown>;

  return c.json({
    ...ORG_CAPABILITY_DEFAULTS,
    ...stored,
    linkJoinMode: stored.linkJoinMode ?? 'request',
  });
});

// PATCH /api/organizations/:id/settings
router.patch('/:id/settings', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  await assertCapability(user.id, id, 'orgSettings');

  const parsed = UpdateOrganizationSettingsSchema.safeParse(await c.req.json());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const [org] = await db
    .select({ settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, id));

  // Merge rather than replace, so a client that knows about fewer capabilities
  // than the server can't silently reset the ones it doesn't render.
  const merged = { ...((org?.settings ?? {}) as object), ...parsed.data };

  const [updated] = await db
    .update(organizations)
    .set({ settings: merged, updatedAt: new Date() })
    .where(eq(organizations.id, id))
    .returning({ settings: organizations.settings });

  return c.json(updated?.settings ?? merged);
});

// POST /api/organizations/:id/leave
router.post('/:id/leave', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');
  await assertOrgRole(user.id, id, 'guest');
  await assertNotLastOwner(id, user.id);
  await endMembership(id, user.id);

  return c.body(null, 204);
});

export default router;
