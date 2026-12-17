import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { accountDevices, and, computerCredentials, computerPairings, computers, eq, gt, isNull } from '@lucidity/db';
import { db, withDatabaseTransaction } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { hashApiKey } from '../lib/apiKeyAuth.js';
import { lockComputerAccount } from '../lib/computerHostAuth.js';
import { unavailablePairing } from '../lib/computerPairing.js';
import { createError, unauthorizedError } from '../lib/errors.js';
import { disconnectCredential } from '../room/credentialSockets.js';
import { reserveComputerSetup } from '../room/computerSetupGate.js';
import { disconnectRoomComputer, liveComputerSetupState, refreshDevicePresence } from '../room/index.js';
import { disconnectUpdateSupervisor, updateSupervisorBusy } from '../room/updates.js';
import { computerPairingCodeSchema, readComputerRequest } from './computerPairing.js';

const expectedId = z.string().min(1).max(128);
const switchInput = z.object({ expectedComputerId: expectedId.nullable(), expectedPairedAt: z.iso.datetime().optional(), code: computerPairingCodeSchema })
  .strict().refine(input => (input.expectedComputerId === null) === (input.expectedPairedAt === undefined));
const disconnectInput = z.object({ expectedComputerId: expectedId, expectedPairedAt: z.iso.datetime() }).strict();

const changed = () => createError('COMPUTER_CHANGED', 'The paired computer changed. Refresh Computer Setup and try again.', 409);
const busy = () => createError('COMPUTER_BUSY', 'Wait for current work to finish, then try again.', 409);

async function desktopCredential(userId: string, keyHash: string, lock = false) {
  const query = db.select({ id: computerCredentials.id }).from(computerCredentials).where(and(
    eq(computerCredentials.userId, userId), eq(computerCredentials.keyHash, keyHash), eq(computerCredentials.desktop, true)));
  const [desktop] = await (lock ? query.for('update') : query);
  if (!desktop) throw createError('DESKTOP_SIGN_IN_REQUIRED', 'Sign in again from an updated desktop app to manage Computer Setup.', 403);
}

async function desktopSession(c: Context) {
  const key = c.req.header('Authorization')?.match(/^Bearer (luc_pc_[A-Za-z0-9_-]{32,128})$/)?.[1];
  if (!key) throw unauthorizedError();
  const user = await getCurrentUser(c);
  const keyHash = hashApiKey(key);
  await desktopCredential(user.id, keyHash);
  return { userId: user.id, keyHash };
}

function activeWork(userId: string) {
  return liveComputerSetupState(userId).activeWork || updateSupervisorBusy(userId);
}

async function computerRecord(userId: string) {
  const [record] = await db.select().from(computers).where(eq(computers.userId, userId));
  return record;
}

function boundComputer(record: Awaited<ReturnType<typeof computerRecord>>) {
  return record && (!record.setupManaged || record.keyHash) ? record : undefined;
}

async function dedicatedCredential(userId: string, keyHash: string) {
  const [row] = await db.select({ id: computerCredentials.id }).from(computerCredentials).where(and(
    eq(computerCredentials.userId, userId), eq(computerCredentials.keyHash, keyHash), eq(computerCredentials.desktop, false)));
  return row;
}

async function status(userId: string) {
  const computer = boundComputer(await computerRecord(userId));
  if (!computer) return {};
  const dedicated = computer.keyHash && await dedicatedCredential(userId, computer.keyHash);
  return { computerId: computer.id, pairedAt: computer.pairedAt.toISOString(),
    sharedCredential: !dedicated && !computer.setupManaged, activeWork: activeWork(userId) };
}

async function change(session: Awaited<ReturnType<typeof desktopSession>>, expected: {
  expectedComputerId: string | null; expectedPairedAt?: string; code?: string;
}) {
  const { userId, keyHash } = session;
  const release = reserveComputerSetup(userId);
  if (!release) throw busy();
  let committed = false;
  try {
    const result = await withDatabaseTransaction(async () => {
      await lockComputerAccount(userId);
      await desktopCredential(userId, keyHash, true);
      const record = await computerRecord(userId);
      const current = boundComputer(record);
      const live = liveComputerSetupState(userId).computerId;
      if ((current?.id ?? null) !== expected.expectedComputerId ||
          (current && current.pairedAt.toISOString() !== expected.expectedPairedAt) ||
          (live && live !== expected.expectedComputerId)) throw changed();
      if (activeWork(userId)) throw busy();

      const now = new Date();
      let replacement: { computerId: string; pairedAt: string } | undefined;
      if (expected.code !== undefined) {
        const [claimed] = await db.update(computerPairings).set({ status: 'approved', userId })
          .where(and(eq(computerPairings.code, expected.code), eq(computerPairings.status, 'pending'), isNull(computerPairings.userId),
            eq(computerPairings.setupAccountId, userId), eq(computerPairings.desktop, false), gt(computerPairings.expiresAt, now)))
          .returning();
        if (!claimed?.setupComputerId) throw unavailablePairing();

        if (claimed.keyHash === current?.keyHash) throw changed();
        const [issued] = await db.insert(computerCredentials)
          .values({ id: claimed.id, userId, name: claimed.name, keyHash: claimed.keyHash }).onConflictDoNothing()
          .returning({ id: computerCredentials.id });
        if (!issued) throw unavailablePairing();
        const pairedAt = new Date(Math.max(now.getTime(), (record?.pairedAt.getTime() ?? 0) + 1));
        replacement = { computerId: claimed.setupComputerId, pairedAt: pairedAt.toISOString() };
        const host = { id: replacement.computerId, name: claimed.name, keyHash: claimed.keyHash, setupManaged: true, pairedAt, lastSeenAt: now };
        await db.insert(computers).values({ userId, ...host }).onConflictDoUpdate({ target: computers.userId, set: host });
      } else {
        await db.update(computers).set({ setupManaged: true, keyHash: null }).where(eq(computers.userId, userId));
      }

      let revoked: string | undefined;
      if (current?.keyHash) {
        const oldKey = current.keyHash;
        const [removed] = await db.delete(computerCredentials).where(and(eq(computerCredentials.userId, userId),
          eq(computerCredentials.keyHash, oldKey), eq(computerCredentials.desktop, false))).returning({ hash: computerCredentials.keyHash });
        revoked = removed?.hash;
        const row = and(eq(accountDevices.userId, userId), eq(accountDevices.role, 'computer'),
          eq(accountDevices.installationId, current.id), eq(accountDevices.principal, oldKey));
        if (revoked) await db.update(accountDevices).set({ revokedAt: now }).where(and(row, isNull(accountDevices.revokedAt)));
        else await db.delete(accountDevices).where(and(row, eq(accountDevices.authKind, 'api-key'), isNull(accountDevices.revokedAt)));
      }
      return { replacement, revoked };
    });
    committed = true;
    disconnectRoomComputer(userId);
    disconnectUpdateSupervisor(userId);
    if (result.revoked) disconnectCredential(result.revoked);
    return result.replacement ? { ...result.replacement, sharedCredential: false, activeWork: false } : {};
  } finally {
    release(committed);
    if (committed) await refreshDevicePresence(userId);
  }
}

export const computerSetupRouter = new Hono();
computerSetupRouter.use('*', async (c, next) => { c.header('Cache-Control', 'private, no-store'); await next(); });
computerSetupRouter.use('*', bodyLimit({ maxSize: 2048, onError: c => c.json({ error: 'Connection request is too large.', code: 'PAYLOAD_TOO_LARGE' }, 413) }));
computerSetupRouter.get('/', async c => c.json(await status((await desktopSession(c)).userId)));
computerSetupRouter.post('/switch', async c => {
  const session = await desktopSession(c);
  const input = await readComputerRequest(c, switchInput);
  return c.json(await change(session, input));
});
computerSetupRouter.post('/disconnect', async c => {
  const session = await desktopSession(c);
  const input = await readComputerRequest(c, disconnectInput);
  return c.json(await change(session, input));
});
