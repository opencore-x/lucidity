import { z } from 'zod';
import { PROPOSAL_KINDS, PROPOSAL_STATUSES, PROPOSAL_LINK_TARGETS } from '../constants.js';

/**
 * A task Lucid heard you commit to. Accepting creates it.
 *
 * `dueDate` is optional and usually absent: "I'll send the quote tomorrow" is a real due date,
 * "I should call them back" isn't, and inventing one puts a deadline on someone's list that
 * they never said. Better to create it undated than to be confidently wrong about when.
 */
export const TaskProposalPayloadSchema = z.object({
  title: z.string().trim().min(1).max(500),
  dueDate: z.coerce.date().optional(),
  projectId: z.uuidv7().nullish(),
});

/**
 * An observation that looks like it's about something you already have.
 *
 * The observation is named separately from the proposal's own `observationId` because a link
 * is *about* that observation — accepting it writes the target onto that row.
 */
export const LinkProposalPayloadSchema = z.object({
  target: z.enum(PROPOSAL_LINK_TARGETS),
  targetId: z.uuidv7(),
  /** Shown in the queue so the choice is legible: "the sauna project", not a uuid. */
  targetName: z.string().max(200),
});

export const ProposalPayloadSchema = z.union([
  TaskProposalPayloadSchema,
  LinkProposalPayloadSchema,
]);

export const ProposalSchema = z.object({
  id: z.uuidv7(),
  userId: z.uuidv7(),
  kind: z.enum(PROPOSAL_KINDS),
  status: z.enum(PROPOSAL_STATUSES),
  summary: z.string(),
  confidence: z.number(),
  payload: z.unknown(),
  observationId: z.uuidv7().nullable(),
  resultId: z.uuidv7().nullable(),
  rejectionReason: z.string().nullable(),
  source: z.string(),
  decidedAt: z.coerce.date().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

/**
 * The queue's row: the proposal plus the words behind it.
 *
 * Carrying the evidence is not a nicety. A proposal you can't check is one you have to accept
 * on faith, and a queue of those is one people stop opening — which is the failure #370 exists
 * to prevent, not a UI detail.
 */
export const ProposalWithEvidenceSchema = ProposalSchema.extend({
  evidence: z
    .object({
      segmentId: z.uuidv7(),
      localDate: z.string(),
      capturedAt: z.coerce.date(),
      /** The exact span that produced it, already sliced — the client never does the maths. */
      quote: z.string(),
    })
    .nullable(),
});

export const CreateProposalSchema = z.object({
  kind: z.enum(PROPOSAL_KINDS),
  summary: z.string().trim().min(1).max(500),
  confidence: z.number().min(0).max(1),
  payload: ProposalPayloadSchema,
  observationId: z.uuidv7().nullish(),
  source: z.string().min(1).max(32),
});

/**
 * Accepting, optionally with edits.
 *
 * "Accept, edit or reject" is three verbs but two outcomes — an edit is an accept of something
 * slightly different, and modelling it as its own state would mean a proposal could be edited
 * and then never decided. The edited payload replaces the proposed one and is what gets
 * applied.
 */
export const AcceptProposalSchema = z.object({
  payload: ProposalPayloadSchema.optional(),
});

export const RejectProposalSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});
