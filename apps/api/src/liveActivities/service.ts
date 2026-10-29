import { CodingActivityRelay, activityPayload } from './engine.js';
import { apnsConfig, sendActivityPush } from './apns.js';

// Use the same current Clerk instance that issued enrollment. Fail closed on outages.
export async function activePushSession(sessionId: string, clerkUserId: string): Promise<boolean> {
  if (!process.env.CLERK_SECRET_KEY) return false;
  try {
    const response = await fetch(`https://api.clerk.com/v1/sessions/${encodeURIComponent(sessionId)}`, {
      headers: { Authorization: `Bearer ${process.env.CLERK_SECRET_KEY}` }, signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return false;
    const session = await response.json() as { user_id?: string; status?: string; expire_at?: number };
    return session.user_id === clerkUserId && session.status === 'active' && (session.expire_at ?? 0) > Date.now();
  } catch { return false; }
}
export const codingActivityRelay = new CodingActivityRelay(async (userId, computerId, state) => {
  if (!apnsConfig()) return;
  // Lazy imports keep room tests and installations without DATABASE_URL importable.
  const [{ activityStore }, { computerStore }] = await Promise.all([import('./store.js'), import('../room/computers.js')]);
  if ((await computerStore.get(userId))?.id !== computerId) return;
  const subscriptions = await activityStore.list(userId, computerId);
  for (const subscription of subscriptions) {
    if (!subscription.pushToken || !await activePushSession(subscription.sessionId, subscription.clerkUserId)) continue;
    // Re-read after the auth request so a concurrent disable/token rotation wins.
    const current = await activityStore.find(subscription.keyHash);
    if (!current || current.disabled || current.pushToken !== subscription.pushToken || current.expiresAt.getTime() <= Date.now()) continue;
    const result = await sendActivityPush({ ...current, pushToken: subscription.pushToken },
      activityPayload(state, Math.floor(Date.now() / 1000)));
    if (result === 'expired' || (result === 'sent' && state.total === 0))
      await activityStore.expire(subscription.id, subscription.pushToken);
  }
});
