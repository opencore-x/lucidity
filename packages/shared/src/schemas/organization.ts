import { z } from 'zod';
import {
  ORG_ROLE_VALUES,
  ORG_ENROLLMENT_MODE_VALUES,
  ORG_CAPABILITY_VALUES,
  ORG_HANDLE_PATTERN,
  ORG_HANDLE_MIN_LENGTH,
  ORG_HANDLE_MAX_LENGTH,
  normalizeOrgHandle,
  isReservedOrgHandle,
} from '../constants.js';

/**
 * What the client sends to create an org. Two fields, and the second is
 * optional — Linear's create call takes only a name and a URL key, and derives
 * the team name and issue-key prefix rather than asking. Ask for the company
 * name, derive the handle, let them edit it after.
 */
export const CreateOrganizationSchema = z.object({
  name: z.string().min(1).max(255),
  handle: z
    .string()
    .max(ORG_HANDLE_MAX_LENGTH)
    .transform(normalizeOrgHandle)
    .refine((s) => s.length >= ORG_HANDLE_MIN_LENGTH && ORG_HANDLE_PATTERN.test(s), {
      message: `Use ${ORG_HANDLE_MIN_LENGTH}-${ORG_HANDLE_MAX_LENGTH} letters, numbers or hyphens`,
    })
    .refine((s) => !isReservedOrgHandle(s), { message: 'That name is reserved' })
    .optional(),
});

export const OrganizationSchema = z.object({
  id: z.uuidv7(),
  name: z.string(),
  handle: z.string(),
  avatarUrl: z.string().nullable(),
  description: z.string().nullable(),
  createdBy: z.uuidv7(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
  /**
   * The caller's role in this org, resolved per-request rather than stored —
   * same shape as ProjectSchema.userAccess. Absent on rows returned to someone
   * who isn't a member (there aren't any such rows today, but don't rely on it).
   */
  viewerRole: z.enum(ORG_ROLE_VALUES).optional(),
  /** Only ever sent to an admin — it is a bearer credential for joining. */
  inviteToken: z.string().optional(),
});

export const UpdateOrganizationSchema = z.object({
  name: z.string().min(1).max(255).optional(),
  avatarUrl: z.string().nullable().optional(),
  description: z.string().max(200).nullable().optional(),
  /** Renaming the handle moves the org's URL, so it goes through the same
   *  validation and the same one-namespace check as claiming it did. */
  handle: z
    .string()
    .max(ORG_HANDLE_MAX_LENGTH)
    .transform(normalizeOrgHandle)
    .refine((s) => s.length >= ORG_HANDLE_MIN_LENGTH && ORG_HANDLE_PATTERN.test(s), {
      message: `Use ${ORG_HANDLE_MIN_LENGTH}-${ORG_HANDLE_MAX_LENGTH} letters, numbers or hyphens`,
    })
    .refine((s) => !isReservedOrgHandle(s), { message: 'That name is reserved' })
    .optional(),
});

/**
 * An organization's public profile — the GitHub-shaped page. What it contains
 * depends on the viewer: a member sees every project, everyone else sees only
 * the public ones. People and their roles are returned only to active members.
 */
export const OrganizationProfileSchema = z.object({
  id: z.uuidv7(),
  name: z.string(),
  handle: z.string(),
  avatarUrl: z.string().nullable(),
  description: z.string().nullable(),
  createdAt: z.coerce.date(),
  viewerRole: z.enum(ORG_ROLE_VALUES).nullable(),
  memberCount: z.number(),
  members: z.array(
    z.object({
      userId: z.uuidv7(),
      role: z.enum(ORG_ROLE_VALUES),
      name: z.string(),
      handle: z.string().nullable(),
      avatarUrl: z.string().nullable(),
    }),
  ),
  projects: z.array(
    z.object({
      id: z.uuidv7(),
      name: z.string(),
      color: z.string().nullable(),
      description: z.string().nullable(),
      visibility: z.enum(['private', 'shared', 'public']),
      /** Open root tasks — what the row is actually asking about. */
      openTasks: z.number(),
    }),
  ),
});

/** An active affiliation: own profile, or an organization shared with the viewer.
 * `role` belongs to the person whose profile is being viewed, not the viewer. */
export const UserOrganizationSchema = z.object({
  id: z.uuidv7(),
  name: z.string(),
  handle: z.string(),
  avatarUrl: z.string().nullable(),
  role: z.enum(ORG_ROLE_VALUES),
});

/**
 * The capability→minimum-role map, plus how the shared join link behaves.
 * Every key optional: a PATCH merges rather than replaces, so an older client
 * can't reset a capability it doesn't know how to render.
 */
export const UpdateOrganizationSettingsSchema = z
  .object({
    linkJoinMode: z.enum(ORG_ENROLLMENT_MODE_VALUES).optional(),
    ...Object.fromEntries(
      ORG_CAPABILITY_VALUES.map((k) => [k, z.enum(ORG_ROLE_VALUES).optional()]),
    ),
  })
  .strict();

/** A member enriched with the joined user identity. No email — see projectMember.ts. */
export const OrganizationMemberWithUserSchema = z.object({
  userId: z.uuidv7(),
  role: z.enum(ORG_ROLE_VALUES),
  invitedBy: z.uuidv7().nullable(),
  suspendedAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
  handle: z.string().nullable(),
});

/** Same one-field-takes-either shape as project invites, for the same reason. */
export const InviteOrganizationMemberSchema = z.object({
  identifier: z.string().min(1),
  role: z.enum(ORG_ROLE_VALUES).default('member'),
});

export const UpdateOrganizationMemberSchema = z.object({
  role: z.enum(ORG_ROLE_VALUES),
});

export const OrganizationDomainSchema = z.object({
  id: z.uuidv7(),
  organizationId: z.uuidv7(),
  domain: z.string(),
  verifiedAt: z.coerce.date().nullable(),
  enrollmentMode: z.enum(ORG_ENROLLMENT_MODE_VALUES),
  createdAt: z.coerce.date(),
});

export const CreateOrganizationDomainSchema = z.object({
  domain: z
    .string()
    .min(3)
    .max(253)
    .transform((d) => d.trim().toLowerCase().replace(/^@/, '')),
  enrollmentMode: z.enum(ORG_ENROLLMENT_MODE_VALUES).default('request'),
});

/** Someone waiting on an admin, with enough identity to decide. */
export const MembershipRequestWithUserSchema = z.object({
  id: z.uuidv7(),
  organizationId: z.uuidv7(),
  userId: z.uuidv7(),
  source: z.string(),
  createdAt: z.coerce.date(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
  handle: z.string().nullable(),
});

/**
 * What an org looks like to someone who is NOT in it yet — the signup discovery
 * screen and the join-link landing page. Deliberately thin: enough to recognise
 * the place and decide, and nothing about who is in it beyond a count.
 */
export const OrganizationPreviewSchema = z.object({
  id: z.uuidv7(),
  name: z.string(),
  handle: z.string(),
  avatarUrl: z.string().nullable(),
  memberCount: z.number(),
  /** How this person would get in if they asked right now. */
  joinMode: z.enum(['auto_join', 'request', 'invite_only']),
  /** Set when they've already asked and are waiting. */
  requestPending: z.boolean(),
});

/**
 * Inviting an address that has no Lucidity account yet.
 *
 * Guest is offered because a contractor is exactly the person you invite by email —
 * they were never going to sign up on their own and then tell you their handle.
 */
export const CreateInvitationSchema = z.object({
  email: z.string().email().max(320),
  role: z.enum(ORG_ROLE_VALUES).default('member'),
});

/** What an org admin sees in the outstanding list. Never carries the token. */
export const InvitationSchema = z.object({
  id: z.uuidv7(),
  email: z.string(),
  role: z.enum(ORG_ROLE_VALUES),
  expiresAt: z.coerce.date(),
  acceptedAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
  invitedByName: z.string().nullable(),
});

/**
 * What the LOGGED-OUT invite page renders. Deliberately says who invited you and
 * where to — "Ankit invited you to Neucleosoft" is the difference between a link
 * someone opens and one they assume is phishing.
 */
export const InvitationPreviewSchema = z.object({
  status: z.enum(['pending', 'accepted', 'expired']),
  email: z.string(),
  role: z.enum(ORG_ROLE_VALUES),
  expiresAt: z.coerce.date(),
  organization: z.object({
    id: z.uuid().optional(),
    name: z.string(),
    handle: z.string(),
    avatarUrl: z.string().nullable(),
  }),
  invitedBy: z.string().nullable(),
  invitedByUserId: z.uuid().nullable().optional(),
});
