import { clerkMiddleware } from '@hono/clerk-auth';
import type { MiddlewareHandler } from 'hono';

declare module 'hono' {
  interface ContextVariableMap {
    legacyClerkAuth: boolean;
  }
}

type Environment = Record<string, string | undefined>;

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
    const host = Buffer.from(key.slice('pk_test_'.length), 'base64')
      .toString()
      .replace(/\$$/, '');
    if (!/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) return false;
    const payload: unknown = JSON.parse(
      Buffer.from(token[1]!, 'base64url').toString(),
    );
    return (
      typeof payload === 'object' &&
      payload !== null &&
      'iss' in payload &&
      payload.iss === `https://${host}`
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
    const middleware = legacy
      ? clerkMiddleware({
          secretKey: process.env.CLERK_LEGACY_SECRET_KEY!,
          publishableKey: process.env.CLERK_LEGACY_PUBLISHABLE_KEY!,
        })
      : clerkMiddleware();
    return middleware(c, next);
  };
}
