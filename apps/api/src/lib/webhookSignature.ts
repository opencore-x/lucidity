import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { Webhook } from 'standardwebhooks';
import { createError } from './errors.js';

export function webhookEncryptionKey(): Buffer {
  const encoded = process.env.WEBHOOK_AUTOMATION_ENCRYPTION_KEY;
  const key = Buffer.from(encoded ?? '', 'base64');
  if (key.length !== 32 || key.toString('base64') !== encoded) {
    throw createError('WEBHOOKS_NOT_CONFIGURED', 'Webhook automations are unavailable on this server.', 503);
  }
  return key;
}

export function sealWebhookSecret(secret: string, ruleId: string, key: Buffer) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(ruleId));
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return [nonce, cipher.getAuthTag(), ciphertext].map(part => part.toString('base64url')).join('.');
}

export function openWebhookSecret(sealed: string, ruleId: string, key: Buffer) {
  const [nonce, tag, ciphertext] = sealed.split('.').map(part => Buffer.from(part, 'base64url'));
  const decipher = createDecipheriv('aes-256-gcm', key, nonce!);
  decipher.setAAD(Buffer.from(ruleId));
  decipher.setAuthTag(tag!);
  return Buffer.concat([decipher.update(ciphertext!), decipher.final()]).toString('utf8');
}

export function verifyWebhook(secret: string, rawBody: string, headers: Headers) {
  const prefix = headers.has('webhook-id') ? 'webhook' : 'svix';
  const id = headers.get(`${prefix}-id`);
  const timestamp = headers.get(`${prefix}-timestamp`);
  const signature = headers.get(`${prefix}-signature`);
  if (!id || !/^[a-zA-Z0-9_-]{1,200}$/.test(id) || !timestamp || !/^\d{1,12}$/.test(timestamp) || !signature) return null;
  try {
    const event: unknown = new Webhook(secret).verify(rawBody, {
      'webhook-id': id,
      'webhook-timestamp': timestamp,
      'webhook-signature': signature,
    });
    return { id, event };
  } catch {
    return null;
  }
}
