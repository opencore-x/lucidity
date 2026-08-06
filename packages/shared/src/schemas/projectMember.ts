import { z } from 'zod';
import {
  MEMBER_ACCESS_VALUES,
  HANDLE_PATTERN,
  normalizeHandle,
  isReservedHandle,
} from '../constants.js';

// What client sends when adding/inviting a member to a project.
// `access` is a consumer-style view/edit picker (Google-Docs model), not RBAC.
export const CreateProjectMemberSchema = z.object({
  projectId: z.uuidv7(),
  userId: z.uuidv7(),
  access: z.enum(MEMBER_ACCESS_VALUES).default('view'),
});

// Full project member schema (database representation)
export const ProjectMemberSchema = CreateProjectMemberSchema.extend({
  id: z.uuidv7(),
  access: z.enum(MEMBER_ACCESS_VALUES),
  invitedBy: z.uuidv7().nullable(),
  createdAt: z.coerce.date(),
});

// Partial schema for updates (only access can change)
export const UpdateProjectMemberSchema = z.object({
  access: z.enum(MEMBER_ACCESS_VALUES),
});

// A member enriched with the joined user identity — the shape the member-roster
// endpoints return for client display (avatar + name next to the access).
//
// Deliberately NO email. A roster is shown to everyone on the project, and on a
// public project that was everyone signed in; a collaborator's address is more
// than the roster needs in either case. users.ts:98 draws the same line.
export const ProjectMemberWithUserSchema = z.object({
  userId: z.uuidv7(),
  access: z.enum(MEMBER_ACCESS_VALUES),
  invitedBy: z.uuidv7().nullable(),
  createdAt: z.coerce.date(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
  /** Null for a member who hasn't claimed one; the roster then shows name only. */
  handle: z.string().nullable(),
});

/**
 * What the client sends to invite a member: ONE field that takes either an @handle or an
 * email, plus the access to grant.
 *
 * Not handle-only, even though the concept doc says "@handle replaces the invite email".
 * `users.handle` is nullable — anyone who hasn't been through the handle gate has none —
 * so handle-only would make those people uninvitable, which is a regression the doc's line
 * doesn't account for. One field rather than two because the person inviting shouldn't
 * have to know which kind of identifier they're holding.
 */
export const InviteProjectMemberSchema = z.object({
  identifier: z.string().min(1),
  access: z.enum(MEMBER_ACCESS_VALUES).default('edit'),
});

/**
 * Classify an invite identifier as a handle or an email.
 *
 * Tries handle FIRST: `normalizeHandle` strips a leading '@' and lowercases, and
 * HANDLE_PATTERN allows no '@' or '.', so an email can never be mistaken for a handle.
 * Shared so the API and the client agree on what a given string means — a client that
 * guessed differently would show one error while the server applied another rule.
 */
export function classifyInvitee(
  input: string,
): { kind: 'handle'; handle: string } | { kind: 'email'; email: string } | null {
  const handle = normalizeHandle(input);
  if (HANDLE_PATTERN.test(handle) && !isReservedHandle(handle)) {
    return { kind: 'handle', handle };
  }
  const email = input.trim().toLowerCase();
  return z.string().email().safeParse(email).success
    ? { kind: 'email', email }
    : null;
}
