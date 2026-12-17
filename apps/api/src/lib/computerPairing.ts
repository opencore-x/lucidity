import { randomBytes } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import {
  and,
  eq,
  isNull,
  lt,
  sql,
  computerPairings,
  computerCredentials,
  users,
} from '@lucidity/db';
import { db } from './db.js';
import { hashApiKey } from './apiKeyAuth.js';
import { createError } from './errors.js';
import { disconnectCredential } from '../room/credentialSockets.js';

export const PAIRING_LIFETIME_MS = 10 * 60 * 1000;
export const unavailablePairing = () =>
  createError(
    'PAIRING_UNAVAILABLE',
    'This connection request has expired or was already used. Start again on your computer.',
    410,
  );

export async function beginPairing(input: {
  name: string;
  secretHash: string;
  keyHash: string;
  desktop?: boolean;
  setup?: { computerId: string; accountId: string };
}) {
  await db
    .delete(computerPairings)
    .where(lt(computerPairings.expiresAt, new Date(Date.now() - 86400000)));
  const id = uuidv7();
  const code = randomBytes(12).toString('hex').toUpperCase();
  const expiresAt = new Date(Date.now() + PAIRING_LIFETIME_MS);
  // Bound outstanding requests. The public endpoint also limits creation rate.
  const result = await db.execute(sql`
    WITH lock AS MATERIALIZED (SELECT pg_advisory_xact_lock(441001)),
    capacity AS (SELECT count(*) AS n FROM computer_pairings, lock WHERE expires_at > now())
    INSERT INTO computer_pairings (id, code, secret_hash, key_hash, name, expires_at, desktop, setup_computer_id, setup_account_id)
    SELECT ${id}::uuid, ${code}, ${input.secretHash}, ${input.keyHash}, ${input.name}, ${expiresAt.toISOString()}::timestamptz,
      ${input.desktop ?? false}, ${input.setup?.computerId ?? null}, ${input.setup?.accountId ?? null}::uuid
    FROM capacity WHERE n < 500 RETURNING id
  `);
  if (!result.rows.length)
    throw createError(
      'SETUP_BUSY',
      'Setup is busy. Please try again shortly.',
      429,
    );
  return { id, code, expiresAt: expiresAt.toISOString() };
}

export async function cancelPairing(id: string, secret: string) {
  const result = await db.execute(sql`
    WITH cancelled AS (
      UPDATE computer_pairings SET status = 'denied'
      WHERE id = ${id}::uuid AND secret_hash = ${hashApiKey(secret)} RETURNING id
    ) DELETE FROM computer_credentials WHERE id IN (SELECT id FROM cancelled) RETURNING key_hash
  `);
  for (const row of result.rows) disconnectCredential(String(row.key_hash));
}

export async function inspectPairing(code: string) {
  const [row] = await db
    .select()
    .from(computerPairings)
    .where(eq(computerPairings.code, code));
  if (!row || row.setupAccountId || row.status !== 'pending' || row.expiresAt.getTime() <= Date.now())
    throw unavailablePairing();
  return {
    name: row.name,
    code: row.code,
    expiresAt: row.expiresAt.toISOString(),
  };
}

export async function approvePairing(code: string, userId: string) {
  // Claim and credential issuance are atomic on both Neon HTTP and node-postgres.
  const result = await db.execute(sql`
    WITH claimed AS (
      UPDATE computer_pairings SET status = 'approved', user_id = ${userId}::uuid
      WHERE code = ${code} AND status = 'pending' AND expires_at > now() AND setup_account_id IS NULL
      RETURNING id, name, key_hash, user_id, desktop
    ) INSERT INTO computer_credentials (id, user_id, name, key_hash, desktop)
      SELECT id, user_id, name, key_hash, desktop FROM claimed RETURNING id
  `);
  if (!result.rows.length) throw unavailablePairing();
}

export async function rejectPairing(code: string) {
  const rows = await db
    .update(computerPairings)
    .set({ status: 'denied' })
    .where(
      and(
        eq(computerPairings.code, code),
        eq(computerPairings.status, 'pending'),
        isNull(computerPairings.setupAccountId),
      ),
    )
    .returning({ id: computerPairings.id });
  if (!rows.length) throw unavailablePairing();
}

export async function pollPairing(id: string, secret: string) {
  const [row] = await db
    .select()
    .from(computerPairings)
    .where(
      and(
        eq(computerPairings.id, id),
        eq(computerPairings.secretHash, hashApiKey(secret)),
      ),
    );
  if (!row || row.expiresAt.getTime() <= Date.now()) throw unavailablePairing();
  if (row.status === 'approved' && row.userId) {
    const [credential] = await db
      .select({ id: computerCredentials.id })
      .from(computerCredentials)
      .where(eq(computerCredentials.id, row.id));
    if (!credential) throw unavailablePairing();
    const [user] = await db
      .select({ name: users.name, email: users.email })
      .from(users)
      .where(eq(users.id, row.userId));
    return { status: 'approved', account: user };
  }
  return { status: row.status };
}
