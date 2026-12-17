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
  computers,
  users,
} from '@lucidity/db';
import { db, withDatabaseTransaction } from './db.js';
import { hashApiKey } from './apiKeyAuth.js';
import { createError } from './errors.js';
import { disconnectCredential } from '../room/credentialSockets.js';
import { boundComputer, lockComputerAccount, readComputerRecord, retireComputerCredential, revokedComputerKey } from './computerHostAuth.js';
import { reserveComputerSetup } from '../room/computerSetupGate.js';
import { liveComputerSetupState } from '../room/index.js';
import { updateSupervisorBusy } from '../room/updates.js';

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
  let release: ReturnType<typeof reserveComputerSetup>;
  let committed = false;
  try {
    const retired = await withDatabaseTransaction(async () => {
      await lockComputerAccount(userId);
      const [claimed] = await db.update(computerPairings).set({ status: 'approved', userId })
        .where(and(eq(computerPairings.code, code), eq(computerPairings.status, 'pending'),
          isNull(computerPairings.setupAccountId), sql`${computerPairings.expiresAt} > now()`))
        .returning();
      if (!claimed || await revokedComputerKey(userId, claimed.keyHash)) throw unavailablePairing();
      const record = claimed.desktop ? undefined : await readComputerRecord(userId);
      const bound = await boundComputer(record);
      if (record?.setupManaged && bound)
        throw createError('COMPUTER_CHANGED', 'Use Computer Setup to switch from your paired computer.', 409);
      if (record && !bound) {
        release = reserveComputerSetup(userId);
        if (!release || liveComputerSetupState(userId).computerId || updateSupervisorBusy(userId))
          throw createError('COMPUTER_BUSY', 'The paired computer is still connected or changing. Try again shortly.', 409);
        if (record.keyHash === claimed.keyHash) throw unavailablePairing();
      }
      const [issued] = await db.insert(computerCredentials).values({
        id: claimed.id, userId, name: claimed.name, keyHash: claimed.keyHash, desktop: claimed.desktop,
      }).onConflictDoNothing().returning({ id: computerCredentials.id });
      if (!issued) throw unavailablePairing();
      if (record && !bound) {
        // Standalone setup has no installation ID in its browser request. Reserve
        // the exact newly approved credential until its first authenticated hello.
        await db.update(computers).set({ id: '', setupManaged: true, keyHash: claimed.keyHash })
          .where(eq(computers.userId, userId));
        return retireComputerCredential(record, new Date());
      }
    });
    committed = true;
    if (retired) disconnectCredential(retired);
  } finally {
    release?.(committed);
  }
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
