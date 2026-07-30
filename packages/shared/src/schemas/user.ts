import { z } from 'zod';
import {
  HANDLE_PATTERN,
  HANDLE_MIN_LENGTH,
  HANDLE_MAX_LENGTH,
  BIO_MAX_LENGTH,
  isReservedHandle,
  normalizeHandle,
  normalizeBio,
} from '../constants.js';

// A public @handle. Normalises before validating, so callers may pass '@Ankit' or
// 'ankit' and both land on the canonical 'ankit' — the API, the DB index and any
// lookup then all agree on one spelling without each remembering to lowercase.
//
// Reserved-word rejection lives here rather than in the route so that every entry
// point (claim, availability check, invite-by-handle) inherits it; a route-level
// check is one someone forgets to copy.
export const HandleSchema = z
  .string()
  .transform(normalizeHandle)
  .refine((h) => HANDLE_PATTERN.test(h), {
    message: `Handle must be ${HANDLE_MIN_LENGTH}–${HANDLE_MAX_LENGTH} characters: letters, numbers or underscores`,
  })
  .refine((h) => /[a-z0-9]/.test(h), {
    message: 'Handle needs at least one letter or number',
  })
  .refine((h) => !isReservedHandle(h), { message: 'That handle is reserved' });

// A profile bio. Normalises to null when blank, so "cleared it" and "never set one"
// are a single state — a stored empty string would render as a blank line under the
// handle and read as a layout bug.
//
// The length check runs AFTER normalisation, because whitespace shouldn't count
// against a tagline; the pre-cap is only there so a huge payload is rejected before
// the collapse regex sees it.
const BIO_TOO_LONG = `Bio must be ${BIO_MAX_LENGTH} characters or fewer`;

export const BioSchema = z
  .string()
  .max(BIO_MAX_LENGTH * 10, { message: BIO_TOO_LONG })
  .transform(normalizeBio)
  .refine((b) => b === null || b.length <= BIO_MAX_LENGTH, {
    message: BIO_TOO_LONG,
  });

// What client sends when creating a user
export const CreateUserSchema = z.object({
  email: z.email().max(255),
  name: z.string().min(2).max(255),
  clerkId: z.string().max(255).optional(),
  avatarUrl: z.string().optional(),
});

// Full user schema (database representation).
//
// `handle` is nullable, not optional-with-a-default: users created before handles
// existed (and every JIT user created on first Clerk login, which has no handle to
// offer) legitimately have none until the onboarding gate makes them pick one.
export const UserSchema = CreateUserSchema.extend({
  id: z.uuidv7(),
  clerkId: z.string().max(255).nullable(),
  avatarUrl: z.string().nullable(),
  handle: z.string().nullable(),
  bio: z.string().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

// Partial schema for updates. Handle is deliberately absent — claiming one goes
// through its own endpoint (uniqueness + reserved-word checks), never a generic
// profile PATCH that would have to re-implement them.
export const UpdateUserSchema = CreateUserSchema.partial();

// What you may change about your own profile from the app.
//
// `bio: null` clears it, and that has to be expressible — an optional-only field can
// say "leave it alone" but not "remove it", which would make the bio one-way.
// Handle stays out for the same reason it's out of UpdateUserSchema.
export const UpdateProfileSchema = z
  .object({
    name: z.string().trim().min(2).max(255),
    bio: BioSchema.nullable(),
  })
  .partial();

// The safe public projection of a user: what any authenticated caller may see about
// someone they looked up by handle. Deliberately NOT the full user — no email, no
// clerkId. This shape exists so the by-handle lookup route can't leak private fields
// by accident, since the leak would be a missing field-pick rather than a visible bug.
export const PublicUserSchema = z.object({
  id: z.uuidv7(),
  handle: z.string(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
});

// The by-handle lookup's shape: the card plus the fields only a profile page shows.
//
// Kept separate from PublicUserSchema rather than widening it, because the card is
// embedded in every connection row, conversation summary and member list — carrying a
// bio through all of those would ship a field none of them render, and a type saying
// it's there when six endpoints don't send it is worse than two honest shapes.
export const PublicProfileSchema = PublicUserSchema.extend({
  bio: z.string().nullable(),
});

// Claiming or changing your own handle.
export const ClaimHandleSchema = z.object({ handle: HandleSchema });
