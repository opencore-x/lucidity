import { z } from 'zod';
import {
  AI_REVIEW_DEPTH_VALUES,
  PROJECT_VISIBILITY_VALUES,
  PROJECT_ACCESS_VALUES,
  PROJECT_KEY_PATTERN,
} from '../constants.js';

// What client sends when creating a project
export const CreateProjectSchema = z.object({
  name: z.string().max(255),
  color: z.string().length(7).optional(),
  description: z.string().optional(),
  isArchived: z.boolean().default(false),
  aiReviewDepth: z.enum(AI_REVIEW_DEPTH_VALUES).default('light'),
  // Which namespace the project lives in. Omitted or null means personal, which
  // is what every project was before organizations existed. Setting it on an
  // update MOVES the project — see the API, which treats that as a handover.
  organizationId: z.uuidv7().nullable().optional(),
});

// Full project schema (database representation)
export const ProjectSchema = CreateProjectSchema.extend({
  id: z.uuidv7(),
  userId: z.uuidv7(),
  organizationId: z.uuidv7().nullable(),
  /** Short quotable prefix — the PROC in PROC-142. Null on older projects. */
  key: z.string().nullable(),
  /** Keys this project used to answer to, oldest first. Appended on a key change. */
  previousKeys: z.array(z.string()).default([]),
  color: z.string().length(7).nullable(),
  description: z.string().nullable(),
  aiReviewDepth: z.enum(AI_REVIEW_DEPTH_VALUES),
  visibility: z.enum(PROJECT_VISIBILITY_VALUES).default('private'),
  // Resolved per-request from the calling user's ownership/membership. Optional
  // because it isn't a stored column — the API attaches it to project responses.
  userAccess: z.enum(PROJECT_ACCESS_VALUES).optional(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

// Partial schema for updates.
//
// `key` is here and not on CreateProjectSchema on purpose: it's derived from the
// name on create (nobody should have to invent one to start a project) but
// editable afterwards, because the name it was derived from will change and
// POLA for a project called Rewind reads as a mistake. Uppercased on the way in
// so "rewi" and "REWI" are the same key.
export const UpdateProjectSchema = CreateProjectSchema.partial().extend({
  key: z
    .string()
    .trim()
    .toUpperCase()
    .regex(PROJECT_KEY_PATTERN, 'A key is 2-6 letters or digits, starting with a letter')
    .nullable()
    .optional(),
});

// One row of the "Shared with you" section on someone's profile: a project both the
// viewer and the profiled user can reach.
//
// `access` is deliberately the VIEWER'S access, not theirs. Two reasons, and the
// choice is the whole design of this shape: showing what the other person can do
// leaks their permissions elsewhere to anyone who can see their profile, and it isn't
// the useful fact anyway — "you can edit Launch" tells you whether tapping through
// will let you change anything. Their access is their business.
export const SharedProjectSchema = z.object({
  id: z.uuidv7(),
  name: z.string(),
  color: z.string().nullable(),
  access: z.enum(PROJECT_ACCESS_VALUES),
});
