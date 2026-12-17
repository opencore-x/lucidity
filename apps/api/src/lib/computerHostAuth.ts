import { and, apiKeys, computerCredentials, computers, eq, sql, users } from '@lucidity/db';
import { db } from './db.js';
import { forbiddenError } from './errors.js';

export type HostPrincipal = { hash: string; kind: 'credential' | 'api-key' };

export async function lockComputerAccount(userId: string) {
  await db.execute(sql`SELECT id FROM ${users} WHERE id = ${userId} FOR UPDATE`);
}

/** Call under the account lock when updating the observed host. */
export async function assertComputerHost(userId: string, computerId: string, auth: HostPrincipal) {
  const [current] = await db.select().from(computers).where(eq(computers.userId, userId));
  if (current?.setupManaged && (auth.kind !== 'credential' || current.id !== computerId || current.keyHash !== auth.hash))
    throw forbiddenError('Use Computer Setup to connect this computer.');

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
