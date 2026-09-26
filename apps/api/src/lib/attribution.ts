import type { Comment, SenderKind } from '@lucidity/shared';

/**
 * Who a comment is attributed to, as a pure decision.
 *
 * Split out of the route for the same reason as `authz-policy.ts`: the interesting cases
 * are the ones you can't easily reach over HTTP. The negative case here — a
 * Clerk-authenticated app session must never be able to label its own comment as Lucid's
 * — can't be exercised with curl without forging a Clerk JWT, so it gets tested here
 * instead of being assumed.
 *
 * The rule, and why it isn't simply "API key means agent":
 *
 * - A Clerk session is a person, always. Whatever the body says, the answer is 'human'.
 *   Before this existed the route spread the client's `source` straight into the row, so
 *   anything holding a user's session could post a comment signed as the agent.
 * - An API-key caller MAY claim to be an agent, and must actually claim it. API keys are
 *   also how iOS Shortcuts capture from the Lock Screen, and that's a human typing. The
 *   key unlocks the claim; it isn't the claim.
 */
export function deriveAuthorKind(input: {
  /** The request authenticated with `Bearer luc_…` rather than a Clerk JWT. */
  viaApiKey: boolean;
  /** The caller asked to be recorded as the agent (legacy `source: 'claude'`). */
  claimsAgent: boolean;
}): SenderKind {
  return input.viaApiKey && input.claimsAgent ? 'agent' : 'human';
}

/**
 * The legacy `comments.source` value for a derived kind.
 *
 * `source` predates `author_kind` and the web task panel still reads it, so the two are
 * written in lockstep rather than left to drift into disagreeing about the same comment.
 */
export function sourceForAuthorKind(kind: SenderKind): 'user' | 'claude' {
  return kind === 'agent' ? 'claude' : 'user';
}

/** Provider is caller-reported display metadata, allowed only after agent attribution. */
export function providerForAuthorKind(
  kind: SenderKind,
  provider: Comment['agentProvider'],
): Comment['agentProvider'] {
  return kind === 'agent' ? provider ?? null : null;
}

/** A model/client claim describes an agent; it never changes the authenticated actor. */
export function agentDetailsForAuthorKind(
  kind: SenderKind,
  details: Pick<Comment, 'agentProvider' | 'agentModel' | 'agentClient'>,
) {
  return {
    agentProvider: providerForAuthorKind(kind, details.agentProvider),
    agentModel: kind === 'agent' ? details.agentModel ?? null : null,
    agentClient: kind === 'agent' ? details.agentClient ?? null : null,
  };
}
