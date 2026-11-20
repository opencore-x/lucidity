import type { Context } from 'hono';
import { getAuth } from '@hono/clerk-auth';
import { users, eq, or } from '@lucidity/db';
import { db } from './db.js';
import { uuidv7 } from 'uuidv7';
import { unauthorizedError, createError } from './errors.js';
import { getUserByApiKey } from './apiKeyAuth.js';
import { devicePrincipal } from './devicePrincipal.js';
import { assertDeviceAllowed } from './accountDevices.js';
import { deletionForIdentity } from './accountDeletion.js';

/**
 * Whether this request authenticated with an API key (`Bearer luc_…`) rather than a Clerk
 * JWT. Used to decide whether a caller is even ALLOWED to claim agent authorship: a
 * Clerk-authenticated phone or web session is a person by definition and can never
 * declare itself an agent, so `author_kind` can't be forged from the app.
 *
 * Note what this deliberately does NOT do: it doesn't equate "API key" with "agent". API
 * keys are also how iOS Shortcuts capture tasks, and that's a human. The key only unlocks
 * the claim; the caller still has to make it.
 */
export function callerUsedApiKey(c: Context): boolean {
  return c.req.header('Authorization')?.startsWith('Bearer luc_') ?? false;
}

/**
 * Get current authenticated user from Clerk context or API key.
 * Creates user in DB on first login (just-in-time sync for Clerk).
 * Throws AppError if not authenticated.
 */
export async function getCurrentUser(c: Context) {
  const principal = devicePrincipal(c);
  if (principal) await assertDeviceAllowed(principal.principal);
  // Check for API key auth first (Bearer luc_...)
  const authHeader = c.req.header('Authorization');
  if (authHeader?.startsWith('Bearer luc_')) {
    const rawKey = authHeader.slice(7); // Remove "Bearer "
    const user = await getUserByApiKey(rawKey);
    if (!user) throw unauthorizedError('Invalid API key');
    return user;
  }

  // Fall through to Clerk auth
  const auth = getAuth(c);

  if (!auth?.userId) {
    throw unauthorizedError();
  }

  // Both signed identities resolve to the same Lucidity UUID during the cutover.
  const [user] = await db
    .select()
    .from(users)
    .where(or(eq(users.clerkId, auth.userId), eq(users.legacyClerkId, auth.userId)));

  if (user) {
    // Lazy one-time backfill: users created before avatar sync have a null avatarUrl.
    // Fetch the Clerk image once and persist it; subsequent requests skip this branch.
    if (!user.avatarUrl) {
      try {
        const clerk = c.get('clerk');
        const clerkUser = await clerk.users.getUser(auth.userId);
        if (clerkUser.imageUrl) {
          const [updated] = await db
            .update(users)
            .set({ avatarUrl: clerkUser.imageUrl })
            .where(eq(users.id, user.id))
            .returning();
          if (updated) return updated;
        }
      } catch {
        // Non-fatal — fall through and return the user without an avatar.
      }
    }
    return user;
  }

  if (await deletionForIdentity(auth.userId)) {
    throw createError('ACCOUNT_DELETED', 'This account has been deleted.', 401);
  }

  // The old instance may authenticate existing installs, but must not create new
  // Lucidity accounts after the production cutover.
  if (c.get('legacyClerkAuth')) {
    throw unauthorizedError('Please update Lucidity to create your account.');
  }

  // First time - fetch user details from Clerk API
  const clerkClient = c.get('clerk');
  const clerkUser = await clerkClient.users.getUser(auth.userId);

  const email = clerkUser.emailAddresses[0]?.emailAddress;
  if (!email) {
    throw new Error('User email not found in Clerk');
  }

  /**
   * Create the row — but assume we are not the only request doing it.
   *
   * The app opens by firing `/users/me`, `/tasks`, `/projects` and `/organizations`
   * at once, so on a genuinely new account all four reach the select above, all four
   * miss, and all four try to insert. A plain insert means one wins and the rest die
   * on a unique violation, which the client renders as a failed fetch on the very
   * first screen a new person sees. Whoever just accepted an invitation is the most
   * likely person to meet it: their account is seconds old.
   *
   * `onConflictDoNothing` makes losing the race free — no row, no throw — and the
   * re-select below picks up the winner's.
   */
  const [created] = await db
    .insert(users)
    .values({
      id: uuidv7(),
      clerkId: auth.userId,
      email,
      name: clerkUser.firstName
        ? `${clerkUser.firstName} ${clerkUser.lastName ?? ''}`.trim()
        : 'User',
      avatarUrl: clerkUser.imageUrl ?? null,
    })
    .onConflictDoNothing()
    .returning();

  if (created) return created;

  // Lost the race: a sibling request created this same Clerk user microseconds ago.
  const [raced] = await db.select().from(users).where(eq(users.clerkId, auth.userId));
  if (raced) return raced;

  /**
   * Not a race. The conflict was on `email`, and it belongs to a row with a different
   * clerk_id — a second Clerk account claiming an address Lucidity already knows.
   *
   * Deliberately refused rather than adopted. Handing the existing account to whoever
   * signs up with its address next is an account takeover, and Clerk will happily
   * issue an id for an address someone else verified first. It reads as a lockout to
   * the person hitting it, which is the correct direction to fail; the alternative
   * fails silently in the other one.
   */
  throw createError(
    'EMAIL_ALREADY_LINKED',
    `${email} already belongs to another Lucidity account. Sign in with the account that owns it, or use a different address.`,
    409,
  );
}
