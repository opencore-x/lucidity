import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { and, asc, eq, notifications, reminderDeliveries, reminderDevices, webhookAutomations, webhookReceipts } from '@lucidity/db';
import { CreateWebhookAutomationSchema, UpdateWebhookAutomationSchema, type WebhookAutomation } from '@lucidity/shared';
import { callerUsedApiKey, getCurrentUser } from '../lib/auth.js';
import { db, withDatabaseTransaction } from '../lib/db.js';
import { badRequestError, createError, forbiddenError, notFoundError } from '../lib/errors.js';
import { openWebhookSecret, sealWebhookSecret, verifyWebhook, webhookEncryptionKey } from '../lib/webhookSignature.js';

const receiverPath = '/webhooks/automations';
const manage = new Hono();
const receive = new Hono();
type Rule = typeof webhookAutomations.$inferSelect;

function publicRule(rule: Rule): WebhookAutomation {
  return {
    id: rule.id,
    name: rule.name,
    eventType: rule.eventType,
    message: rule.message,
    push: rule.push,
    enabled: rule.enabled,
    hasSecret: rule.encryptedSecret !== null,
    verifiedAt: rule.verifiedAt?.toISOString() ?? null,
    lastDeliveryAt: rule.lastDeliveryAt?.toISOString() ?? null,
    endpointPath: `${receiverPath}/${rule.id}`,
  };
}

function automationId(value: string) {
  if (!z.uuidv7().safeParse(value).success) throw notFoundError('Webhook automation not found.');
  return value;
}

function ownedRule(id: string, userId: string) {
  return and(eq(webhookAutomations.id, id), eq(webhookAutomations.userId, userId));
}

manage.use('*', bodyLimit({ maxSize: 4_096 }));
manage.get('/', async c => {
  const user = await getCurrentUser(c);
  const rules = await db.select().from(webhookAutomations)
    .where(eq(webhookAutomations.userId, user.id)).orderBy(asc(webhookAutomations.name));
  return c.json(rules.map(publicRule));
});

manage.post('/', async c => {
  const user = await getCurrentUser(c);
  webhookEncryptionKey();
  const parsed = CreateWebhookAutomationSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw badRequestError('Provide a name, event type and one-line notification message.');
  const [created] = await db.insert(webhookAutomations).values({ ...parsed.data, id: uuidv7(), userId: user.id })
    .onConflictDoNothing({ target: [webhookAutomations.userId, webhookAutomations.name] }).returning();
  if (created) return c.json(publicRule(created), 201);

  const [existing] = await db.select().from(webhookAutomations).where(and(
    eq(webhookAutomations.userId, user.id), eq(webhookAutomations.name, parsed.data.name),
  ));
  if (existing?.eventType === parsed.data.eventType && existing.message === parsed.data.message && existing.push === parsed.data.push) {
    return c.json(publicRule(existing));
  }
  throw createError('AUTOMATION_NAME_IN_USE', 'A webhook automation already uses this name.', 409);
});

manage.patch('/:id', async c => {
  const user = await getCurrentUser(c);
  const where = ownedRule(automationId(c.req.param('id')), user.id);
  const parsed = UpdateWebhookAutomationSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success || !Object.keys(parsed.data).length) throw badRequestError('Provide a webhook automation change.');
  const updated = await withDatabaseTransaction(async () => {
    const [rule] = await db.select().from(webhookAutomations).where(where).for('update');
    if (!rule) throw notFoundError('Webhook automation not found.');
    const sameEventType = parsed.data.eventType === undefined || parsed.data.eventType === rule.eventType;
    if (parsed.data.enabled && (!rule.verifiedAt || !sameEventType)) {
      throw createError('WEBHOOK_TEST_REQUIRED', 'Send a signed test for this event type before enabling the automation.', 409);
    }
    const [next] = await db.update(webhookAutomations).set({
      ...parsed.data,
      ...(sameEventType ? {} : { enabled: false, verifiedAt: null, lastDeliveryAt: null }),
    }).where(where).returning();
    return next!;
  }).catch(error => {
    if ((error as { cause?: { code?: string; constraint?: string } }).cause?.constraint === 'webhook_automations_user_name') {
      throw createError('AUTOMATION_NAME_IN_USE', 'A webhook automation already uses this name.', 409);
    }
    throw error;
  });
  return c.json(publicRule(updated));
});

manage.put('/:id/secret', async c => {
  const user = await getCurrentUser(c);
  if (callerUsedApiKey(c)) throw forbiddenError('Enter the signing secret in the Lucidity app.');
  const id = automationId(c.req.param('id'));
  const parsed = z.object({ secret: z.string().trim().max(128).startsWith('whsec_') }).strict()
    .safeParse(await c.req.json().catch(() => null));
  const encoded = parsed.data?.secret.slice('whsec_'.length);
  const decoded = Buffer.from(encoded ?? '', 'base64');
  if (!parsed.success || decoded.length < 24 || decoded.length > 64 || decoded.toString('base64') !== encoded) {
    throw badRequestError('Enter a valid Standard Webhooks signing secret.');
  }
  const encryptedSecret = sealWebhookSecret(parsed.data.secret, id, webhookEncryptionKey());
  const [updated] = await db.update(webhookAutomations).set({
    encryptedSecret, enabled: false, verifiedAt: null, lastDeliveryAt: null,
  }).where(ownedRule(id, user.id)).returning();
  if (!updated) throw notFoundError('Webhook automation not found.');
  return c.json(publicRule(updated));
});

manage.delete('/:id', async c => {
  const user = await getCurrentUser(c);
  await db.delete(webhookAutomations).where(ownedRule(automationId(c.req.param('id')), user.id));
  return c.body(null, 204);
});

receive.post('/:id', bodyLimit({ maxSize: 256 * 1024 }), async c => {
  const id = automationId(c.req.param('id'));
  const where = eq(webhookAutomations.id, id);
  const [candidate] = await db.select({ encryptedSecret: webhookAutomations.encryptedSecret })
    .from(webhookAutomations).where(where);
  if (!candidate?.encryptedSecret) throw notFoundError('Webhook endpoint unavailable.');
  const secret = openWebhookSecret(candidate.encryptedSecret, id, webhookEncryptionKey());
  const verified = verifyWebhook(secret, await c.req.text(), c.req.raw.headers);
  if (!verified) return c.json({ error: 'Invalid webhook signature or body.' }, 400);
  const event = z.object({ type: CreateWebhookAutomationSchema.shape.eventType }).safeParse(verified.event);
  if (!event.success) return c.json({ error: 'Expected a JSON object with an event type.' }, 400);
  const deliveryHash = createHash('sha256').update(verified.id).digest('hex');

  const outcome = await withDatabaseTransaction(async () => {
    const [rule] = await db.select().from(webhookAutomations).where(where).for('update');
    if (!rule || rule.encryptedSecret !== candidate.encryptedSecret) return 'changed';
    if (rule.eventType !== event.data.type) return 'ignored';
    const [receipt] = await db.insert(webhookReceipts).values({ automationId: id, deliveryHash }).onConflictDoNothing().returning();
    if (!receipt) return 'duplicate';

    const now = new Date();
    if (!rule.enabled) {
      await db.update(webhookAutomations).set({ verifiedAt: now }).where(where);
      return 'verified';
    }

    const notificationId = uuidv7();
    await db.insert(notifications).values({
      id: notificationId, userId: rule.userId, kind: 'webhook', targetType: 'automation', targetId: id, summary: rule.message,
    });
    if (rule.push && process.env.REMINDER_PUSH_ENABLED === 'true') {
      const devices = await db.select({ id: reminderDevices.id }).from(reminderDevices)
        .where(and(eq(reminderDevices.userId, rule.userId), eq(reminderDevices.disabled, false)));
      if (devices.length) await db.insert(reminderDeliveries).values(devices.map(device => ({
        deviceId: device.id, notificationId, scheduledAt: now, deliveryKey: `webhook:${notificationId}`,
      })));
    }
    await db.update(webhookAutomations).set({ lastDeliveryAt: now }).where(where);
    return 'delivered';
  });

  if (outcome === 'changed') return c.json({ error: 'Webhook endpoint changed. Retry with the current secret.' }, 409);
  return c.json({ outcome });
});

export { manage as webhookAutomationRouter, receive as webhookReceiverRouter, receiverPath };
