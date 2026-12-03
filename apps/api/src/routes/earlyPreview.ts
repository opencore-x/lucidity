import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { consumeRateLimit, rateLimitRetryAfter } from '../lib/rateLimit.js';

const requestSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).email(),
  platforms: z.array(z.enum(['iOS', 'iPadOS', 'Android', 'watchOS'])).min(1).max(4)
    .transform(values => [...new Set(values)]),
  consent: z.literal(true),
  willingToTest: z.boolean().optional(),
}).strict();
export type EarlyPreviewRequest = z.infer<typeof requestSchema>;

export function createEarlyPreviewRouter(save = async (request: EarlyPreviewRequest) => {
  const { db } = await import('../lib/db.js');
  const { earlyPreviewRequests, sql } = await import('@lucidity/db');
  await db.insert(earlyPreviewRequests).values({
    email: request.email,
    platforms: request.platforms,
    consentVersion: 'preview-invitations-2026-12-03',
    willingToTest: request.willingToTest ?? false,
  }).onConflictDoUpdate({
    target: earlyPreviewRequests.email,
    // A retry is harmless, and a second device choice keeps the earlier choices.
    set: {
      platforms: sql`ARRAY(SELECT DISTINCT unnest(${earlyPreviewRequests.platforms} || excluded.platforms) ORDER BY 1)`,
      // Older forms omit this field; only an explicit choice changes the preference.
      ...(request.willingToTest === undefined ? {} : { willingToTest: request.willingToTest }),
    },
  });
}) {
  const router = new Hono();
  router.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  router.post('/', bodyLimit({ maxSize: 4096 }), async c => {
    const url = new URL(c.req.url);
    const origin = c.req.header('Origin');
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (origin !== 'https://lucidity.build' && !(local && origin === url.origin)) {
      return c.json({ error: 'Please join from lucidity.build.' }, 403);
    }
    if (!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) {
      return c.json({ error: 'Send the preview request as JSON.' }, 415);
    }
    const globalKey = 'early-preview:global';
    if (!consumeRateLimit(globalKey, 60, 60_000)) {
      c.header('Retry-After', String(rateLimitRetryAfter(globalKey)));
      return c.json({ error: 'Too many requests. Please try again in a minute.' }, 429);
    }
    const input = requestSchema.safeParse(await c.req.json().catch(error => {
      if (error instanceof SyntaxError) return null;
      throw error; // Preserve the body-size middleware's rejection for streamed requests.
    }));
    if (!input.success) {
      return c.json({ error: 'Enter a valid email, choose at least one device and agree to preview invitations.' }, 400);
    }
    // Bounded process-local abuse guard. No IP addresses or plaintext email keys.
    const key = `early-preview:${createHash('sha256').update(input.data.email).digest('hex')}`;
    if (!consumeRateLimit(key, 3, 3_600_000)) {
      c.header('Retry-After', String(rateLimitRetryAfter(key)));
      return c.json({ error: 'Please wait before submitting this address again.' }, 429);
    }
    try {
      await save(input.data);
    } catch {
      // Database errors can contain the submitted address. Do not log them.
      return c.json({ error: 'We couldn’t save your request. Please try again shortly.' }, 503);
    }
    // Identical responses for new and existing addresses avoid membership probes.
    return c.json({ message: 'You’re on the list. We’ll email you when a preview place is available.' }, 200);
  });
  return router;
}
