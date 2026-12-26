import { accountDevices, and, apiKeys, computerCredentials, computers, eq, isNull, sql, users } from '@lucidity/db';
import { uuidv7 } from 'uuidv7';
import { db } from './db.js';
import { forbiddenError } from './errors.js';

export type HostPrincipal = { hash: string; kind: 'credential' | 'api-key' };
type ComputerRecord = typeof computers.$inferSelect;

export async function readComputerRecord(userId: string) {
  const [record] = await db.select().from(computers).where(eq(computers.userId, userId));
  return record;
}

export async function boundComputer(record: ComputerRecord | undefined) {
  if (!record?.id || (record.setupManaged && !record.keyHash)) return;
  const hosts = await db.select({ revokedAt: accountDevices.revokedAt }).from(accountDevices).where(and(
    eq(accountDevices.userId, record.userId),
    record.keyHash ? eq(accountDevices.principal, record.keyHash)
      : and(eq(accountDevices.role, 'computer'), eq(accountDevices.installationId, record.id)),
  ));
  if (hosts.length && hosts.every(host => host.revokedAt)) return;
  if (record.keyHash) {
    const [key] = await db.select({ id: computerCredentials.id }).from(computerCredentials).where(and(
      eq(computerCredentials.userId, record.userId), eq(computerCredentials.keyHash, record.keyHash), eq(computerCredentials.desktop, false)));
    if (!key) {
      if (record.setupManaged) return;
      const [legacy] = await db.select({ id: apiKeys.id }).from(apiKeys)
        .where(and(eq(apiKeys.userId, record.userId), eq(apiKeys.keyHash, record.keyHash)));
      if (!legacy) return;
    }
  }
  return record;
}

export async function lockComputerAccount(userId: string) {
  await db.execute(sql`SELECT id FROM ${users} WHERE id = ${userId} FOR UPDATE`);
}

export async function revokedComputerKey(userId: string, hash: string) {
  const [device] = await db.select({ revokedAt: accountDevices.revokedAt }).from(accountDevices)
    .where(and(eq(accountDevices.userId, userId), eq(accountDevices.principal, hash)));
  return !!device?.revokedAt;
}

/** Revoke only a proven dedicated credential. A shared API key stays usable by integrations. */
export async function retireComputerCredential(record: ComputerRecord | undefined, now: Date) {
  if (!record?.keyHash) return;
  const { userId, keyHash } = record;
  const [removed] = await db.delete(computerCredentials).where(and(eq(computerCredentials.userId, userId),
    eq(computerCredentials.keyHash, keyHash), eq(computerCredentials.desktop, false))).returning({ hash: computerCredentials.keyHash });
  if (removed) {
    await db.insert(accountDevices).values({ id: uuidv7(), userId, principal: keyHash, authKind: 'credential',
      role: 'computer', kind: 'desktop', installationId: record.id, name: record.name, revokedAt: now })
      .onConflictDoUpdate({ target: [accountDevices.userId, accountDevices.principal],
        set: { revokedAt: sql`COALESCE(${accountDevices.revokedAt}, ${now.toISOString()}::timestamptz)` } });
    return removed.hash;
  }
  await db.delete(accountDevices).where(and(eq(accountDevices.userId, userId), eq(accountDevices.role, 'computer'),
    eq(accountDevices.installationId, record.id), eq(accountDevices.principal, keyHash),
    eq(accountDevices.authKind, 'api-key'), isNull(accountDevices.revokedAt)));
}

/**
 * A computer's own key is not an app sign-in. A Desktop key usually says so, but one
 * issued before the marker is told apart by never having been used as a computer.
 */
export async function isComputerKey(userId: string, hash: string) {
  const [key] = await db.select({ desktop: computerCredentials.desktop }).from(computerCredentials)
    .where(and(eq(computerCredentials.userId, userId), eq(computerCredentials.keyHash, hash)));
  if (key?.desktop) return false;
  if ((await readComputerRecord(userId))?.keyHash === hash) return true;
  const [hosted] = await db.select({ id: accountDevices.id }).from(accountDevices).where(and(
    eq(accountDevices.userId, userId), eq(accountDevices.principal, hash), eq(accountDevices.role, 'computer')));
  return !!hosted;
}

/** Call under the account lock when updating the observed host. */
export async function assertComputerHost(userId: string, computerId: string, auth: HostPrincipal) {
  const current = await readComputerRecord(userId);
  if (current?.setupManaged && (auth.kind !== 'credential' || (current.id && current.id !== computerId) || current.keyHash !== auth.hash))
    throw forbiddenError('Use Computer Setup to connect this computer.');
  if (current?.id && !await boundComputer(current))
    throw forbiddenError('Approve a new pairing to connect this computer.');
  if (await revokedComputerKey(userId, auth.hash)) throw forbiddenError('Approve a new pairing to connect this computer.');

  if (auth.kind === 'credential') {
    const [key] = await db.select({ desktop: computerCredentials.desktop }).from(computerCredentials)
      .where(and(eq(computerCredentials.userId, userId), eq(computerCredentials.keyHash, auth.hash)));
    if (key && !key.desktop) return;
  } else {
    const [key] = await db.select({ id: apiKeys.id }).from(apiKeys)
      .where(and(eq(apiKeys.userId, userId), eq(apiKeys.keyHash, auth.hash)));
    if (key) return;
  }
  throw forbiddenError('A computer credential is required.');
}
