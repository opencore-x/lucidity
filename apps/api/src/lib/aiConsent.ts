import { aiConsents, eq, sql } from '@lucidity/db';
import { AI_CONSENT_REQUIRED, AI_CONSENT_VERSION, type AiConsent } from '@lucidity/shared';
import { db } from './db.js';

/**
 * Consent to send task text to the hosted AI provider. `available` is the grant on its
 * own (a personal one, or an organization's where the person is a member), because
 * `capture_grant_matches` already folds consent in and would hide the question.
 */
export async function aiConsentState(userId: string): Promise<AiConsent> {
  const [grant, [consent]] = await Promise.all([
    db.execute(sql`SELECT 1 FROM feature_grants g
      WHERE g.feature = 'smart_capture' AND g.revoked_at IS NULL
        AND g.starts_at <= now() AND (g.ends_at IS NULL OR g.ends_at > now())
        AND (g.user_id = ${userId}::uuid OR EXISTS (SELECT 1 FROM organization_members m
          WHERE m.organization_id = g.organization_id AND m.user_id = ${userId}::uuid
            AND m.suspended_at IS NULL AND m.role <> 'guest'))
      LIMIT 1`),
    db.select().from(aiConsents).where(eq(aiConsents.userId, userId)),
  ]);
  return {
    available: (grant as unknown as { rows: unknown[] }).rows.length > 0,
    granted: consent?.granted ?? null,
    decidedAt: consent?.decidedAt.toISOString() ?? null,
  };
}

export async function recordAiConsent(userId: string, granted: boolean): Promise<AiConsent> {
  await db.insert(aiConsents).values({ userId, granted, disclosureVersion: AI_CONSENT_VERSION })
    .onConflictDoUpdate({ target: aiConsents.userId,
      set: { granted, disclosureVersion: AI_CONSENT_VERSION, decidedAt: new Date() } });
  return aiConsentState(userId);
}

/**
 * For an AI route whose grant check came back empty: the body to answer with when the
 * account has the feature and has only not agreed yet, so the app can ask instead of
 * reporting the feature as missing.
 */
export async function consentRequired(userId: string, error: string) {
  const state = await aiConsentState(userId);
  return state.available && state.granted !== true ? { error, code: AI_CONSENT_REQUIRED } : null;
}
