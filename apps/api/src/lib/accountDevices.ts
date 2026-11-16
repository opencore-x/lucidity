import { accountDevices, users, computerCredentials, apiKeys, quickCaptureCredentials, watchCaptureCredentials, codingActivities, reminderDevices, eq, and, isNull, sql } from '@lucidity/db';
import { uuidv7 } from 'uuidv7';
import { availableDeviceName, type RegisterDevice } from '@lucidity/shared';
import { db, withDatabaseTransaction } from './db.js';
import { type DevicePrincipal } from './devicePrincipal.js';
import { notFoundError, createError } from './errors.js';
import { disconnectDevice } from '../room/deviceSockets.js';
import { disconnectCredential } from '../room/credentialSockets.js';

export async function assertDeviceAllowed(principal: string) {
  const [row] = await db.select({ revokedAt: accountDevices.revokedAt }).from(accountDevices).where(eq(accountDevices.principal, principal)).limit(1);
  if (row?.revokedAt) throw createError('DEVICE_REVOKED', 'This device was removed. Sign in again.', 401);
}
export async function registerDevice(userId: string, auth: DevicePrincipal, profile: RegisterDevice, role: 'computer' | 'access' = 'access') {
  return withDatabaseTransaction(async () => {
    // Serialize registration and removal, including first registration of the same identity.
    await db.execute(sql`SELECT id FROM ${users} WHERE id = ${userId} FOR UPDATE`);
    const { reminderDeviceId, ...storedProfile } = profile;
    if (reminderDeviceId) await db.update(reminderDevices).set({ sessionPrincipal: auth.principal })
      .where(and(eq(reminderDevices.userId, userId), eq(reminderDevices.id, reminderDeviceId)));
    const rows = await db.select().from(accountDevices).where(eq(accountDevices.userId, userId));
    const current = rows.find(row => row.principal === auth.principal);
    if (current?.revokedAt) throw createError('DEVICE_REVOKED', 'This device was removed. Sign in again.', 401);
    if (current) {
      const [updated] = await db.update(accountDevices).set({ lastSeenAt: new Date(), appVersion: profile.appVersion ?? current.appVersion,
        kind: profile.kind, role, installationId: profile.installationId,
      }).where(eq(accountDevices.id, current.id)).returning();
      return updated!;
    }
    if (rows.filter(row => !row.revokedAt).length >= 100) throw createError('DEVICE_LIMIT', 'Remove an unused device before adding another.', 409);
    const name = availableDeviceName(profile.name, rows.filter(row => !row.revokedAt).map(row => row.name));
    const [created] = await db.insert(accountDevices).values({ id: uuidv7(), userId, ...auth, ...storedProfile, name, role }).returning();
    return created!;
  });
}
export async function renameAccountDevice(userId: string, id: string, name: string) {
  const [row] = await db.update(accountDevices).set({ name, customName: true })
    .where(and(eq(accountDevices.userId, userId), eq(accountDevices.id, id), isNull(accountDevices.revokedAt))).returning();
  if (!row) throw notFoundError('Device not found.');
  return row;
}
export async function removeAccountDevice(userId: string, id: string) {
  const [row] = await db.select().from(accountDevices).where(and(eq(accountDevices.userId, userId), eq(accountDevices.id, id)));
  if (!row) throw notFoundError('Device not found.');
  // Revoke through the issuer that authenticated this session, never through a client-supplied session ID.
  if (row.authKind === 'clerk' && row.sessionId && !row.revokedAt) {
    const secret = row.legacy ? process.env.CLERK_LEGACY_SECRET_KEY : process.env.CLERK_SECRET_KEY;
    if (!secret) throw new Error('The sign-in service is unavailable. Try again.');
    const response = await fetch(`https://api.clerk.com/v1/sessions/${encodeURIComponent(row.sessionId)}/revoke`, {
      method: 'POST', headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(15_000), redirect: 'error',
    });
    if (!response.ok && response.status !== 404) {
      // A previous attempt may have revoked Clerk before the database write failed.
      const check = await fetch(`https://api.clerk.com/v1/sessions/${encodeURIComponent(row.sessionId)}`, {
        headers: { Authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(15_000), redirect: 'error',
      });
      const session = check.ok ? await check.json() as { status?: string } : undefined;
      if (check.status !== 404 && !['revoked', 'ended', 'expired', 'abandoned', 'removed'].includes(session?.status ?? ''))
        throw new Error('Could not revoke the sign-in session. Try again.');
    }
  }
  await withDatabaseTransaction(async () => {
    await db.execute(sql`SELECT id FROM ${users} WHERE id = ${userId} FOR UPDATE`);
    await db.update(accountDevices).set({ revokedAt: row.revokedAt ?? new Date() })
      .where(and(eq(accountDevices.userId, userId), eq(accountDevices.id, id)));
    await db.update(reminderDevices).set({ disabled: true, updatedAt: new Date() })
      .where(and(eq(reminderDevices.userId, userId), eq(reminderDevices.sessionPrincipal, row.principal)));
    if (row.sessionId) {
      await db.delete(codingActivities).where(and(eq(codingActivities.userId, userId), eq(codingActivities.sessionId, row.sessionId)));
      await db.delete(quickCaptureCredentials).where(and(eq(quickCaptureCredentials.userId, userId), eq(quickCaptureCredentials.sessionId, row.sessionId)));
      await db.delete(watchCaptureCredentials).where(and(eq(watchCaptureCredentials.userId, userId), eq(watchCaptureCredentials.sessionId, row.sessionId)));
    }
    if (row.authKind === 'credential') await db.delete(computerCredentials).where(and(eq(computerCredentials.userId, userId), eq(computerCredentials.keyHash, row.principal)));
    if (row.authKind === 'api-key') await db.delete(apiKeys).where(and(eq(apiKeys.userId, userId), eq(apiKeys.keyHash, row.principal)));
  });
  disconnectDevice(row.principal);
  if (row.authKind === 'credential') disconnectCredential(row.principal);
}
