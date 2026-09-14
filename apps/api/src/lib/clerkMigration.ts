import { clerkMiddleware, getAuth } from '@hono/clerk-auth';
import type { MiddlewareHandler } from 'hono';

declare module 'hono' {
  interface ContextVariableMap {
    legacyClerkAuth: boolean;
  }
}

type Environment = Record<string, string | undefined>;

function issuerForKey(key: string | undefined): string | undefined {
  if (!key || !/^pk_(test|live)_[A-Za-z0-9_=-]+$/.test(key)) return undefined;
  const host = Buffer.from(key.split('_')[2]!, 'base64')
    .toString()
    .replace(/\$$/, '');
  return /^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/i.test(host)
    ? `https://${host}`
    : undefined;
}

/** The decoded issuer only selects a verifier. Clerk still verifies the JWT. */
export function usesLegacyClerk(
  authorization: string | undefined,
  environment: Environment = process.env,
  now = Date.now(),
): boolean {
  if (!environment.CLERK_PUBLISHABLE_KEY?.startsWith('pk_live_')) return false;
  const key = environment.CLERK_LEGACY_PUBLISHABLE_KEY;
  if (
    !key?.startsWith('pk_test_') ||
    !environment.CLERK_LEGACY_SECRET_KEY?.startsWith('sk_test_')
  ) {
    return false;
  }
  const until = Date.parse(environment.CLERK_LEGACY_AUTH_UNTIL ?? '');
  if (!Number.isFinite(until) || now >= until) return false;
  if (!authorization?.startsWith('Bearer ') || authorization.length > 16_384)
    return false;
  const token = authorization.slice(7).split('.');
  if (token.length !== 3 || token.some((part) => !part)) return false;
  try {
    const issuer = issuerForKey(key);
    if (!issuer) return false;
    const payload: unknown = JSON.parse(
      Buffer.from(token[1]!, 'base64url').toString(),
    );
    return (
      typeof payload === 'object' &&
      payload !== null &&
      'iss' in payload &&
      payload.iss === issuer
    );
  } catch {
    return false;
  }
}

/** Accept existing development sessions only during an explicitly dated cutover. */
export function clerkMigrationMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    const legacy = usesLegacyClerk(c.req.header('Authorization'));
    c.set('legacyClerkAuth', legacy);
    const expectedIssuer = issuerForKey(
      legacy
        ? process.env.CLERK_LEGACY_PUBLISHABLE_KEY
        : process.env.CLERK_PUBLISHABLE_KEY,
    );
    const middleware = legacy
      ? clerkMiddleware({
          secretKey: process.env.CLERK_LEGACY_SECRET_KEY!,
          publishableKey: process.env.CLERK_LEGACY_PUBLISHABLE_KEY!,
        })
      : clerkMiddleware();
    return middleware(c, async () => {
      const auth = getAuth(c);
      // Clerk's SDK caches signing keys by kid across client instances. Check the
      // VERIFIED issuer as well, so a cached old key cannot extend the cutover or
      // let an old cookie authenticate through the production verifier.
      if (
        auth?.userId &&
        (!expectedIssuer || auth.sessionClaims?.iss !== expectedIssuer)
      ) {
        c.res = c.json(
          {
            error: 'Please sign in again with the latest version of Lucidity.',
            code: 'UNAUTHORIZED',
          },
          401,
        );
        return;
      }
      await next();
    });
  };
}
