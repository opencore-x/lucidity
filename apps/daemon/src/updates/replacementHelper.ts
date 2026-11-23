// @ts-expect-error Node 22 runtime API; the repository's Node type baseline is 20.
import { DatabaseSync } from 'node:sqlite';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { assertPrivateControlPath, preparePrivateControlDirectory } from './privateControlPath.js';

const intentSchema = z.object({
  id: z.string().uuid(), installation: z.string().min(1).max(4096),
  // Hash of the immutable, operator-provisioned request; never executable input.
  requestHash: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export type ReplacementIntent = z.infer<typeof intentSchema>;
const phaseSchema = z.enum(['draining', 'detaching', 'replacing', 'starting', 'verifying', 'resuming', 'complete']);
const stateSchema = z.object({ schema: z.literal(1), intent: intentSchema, phase: phaseSchema }).strict();
export type ReplacementState = z.infer<typeof stateSchema>;

/** All effects must be idempotent and bound to the immutable request. A returned
 * promise is a verified postcondition, not merely an accepted OS command.
 * detach must reprove drain OR already-absent service and daemon ownership before
 * stopping/unregistering anything. start must reject a foreign registered job.
 * verify must authenticate the replacement supervisor and reprove its parked
 * handover. resume must verify the matching cancellation; unknown replies fail.
 * The helper never treats an earlier persisted phase as a fresh drain receipt. */
export type ReplacementDriver = {
  drain(id: string): Promise<void>;
  detach(id: string): Promise<void>;
  replace(): Promise<void>;
  start(): Promise<void>;
  verify(id: string): Promise<void>;
  resume(id: string): Promise<void>;
};

async function privateDatabaseFile(path: string) {
  let file;
  try { file = await open(path, 'wx', 0o600); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  try { await assertPrivateControlPath(path, false); }
  finally { await file?.close(); }
  for (const suffix of ['-journal', '-wal', '-shm']) {
    try { await assertPrivateControlPath(path + suffix, false); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
}

/** A helper owns a separate OS-released lock across durable state commits. It
 * must run outside the supervisor being replaced. One immutable intent owns the
 * installation until explicit recovery/archival; no request overwrites it.
 * Parent trust has the same installer-provisioning contract as discovery. */
export async function openReplacementHelper(directory: string, raw: ReplacementIntent) {
  const intent = intentSchema.parse(raw);
  await preparePrivateControlDirectory(directory);
  const lockPath = join(directory, 'replacement-owner.sqlite');
  await privateDatabaseFile(lockPath);
  const lock = new DatabaseSync(lockPath);
  let db: InstanceType<typeof DatabaseSync> | undefined;
  try {
    lock.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE;');
    const path = join(directory, 'replacement.sqlite');
    await privateDatabaseFile(path);
    db = new DatabaseSync(path);
    db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS replacement (id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL);');
    const database = db;
    const row = database.prepare('SELECT value FROM replacement WHERE id=1').get() as { value: string } | undefined;
    let state: ReplacementState = row ? stateSchema.parse(JSON.parse(row.value)) : { schema: 1, intent, phase: 'draining' };
    if (JSON.stringify(state.intent) !== JSON.stringify(intent)) throw Error('Another immutable replacement intent owns this installation');
    const write = (next: ReplacementState) => {
      const validated = stateSchema.parse(next);
      database.prepare('INSERT INTO replacement(id,value) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(JSON.stringify(validated));
      state = validated;
    };
    if (!row) write(state);
    let running: Promise<void> | undefined, closing: Promise<void> | undefined, closed = false;
    return {
      read(): ReplacementState { if (closed) throw Error('Replacement helper is closed'); return structuredClone(state); },
      run(driver: ReplacementDriver): Promise<void> {
        if (closing || closed) return Promise.reject(Error('Replacement helper is closing'));
        if (running) return running;
        running = Promise.resolve().then(async () => {
          while (state.phase !== 'complete') {
            const phase = state.phase;
            const steps = {
              draining: () => driver.drain(intent.id), detaching: () => driver.detach(intent.id),
              replacing: () => driver.replace(), starting: () => driver.start(),
              verifying: () => driver.verify(intent.id), resuming: () => driver.resume(intent.id),
            };
            await steps[phase]();
            const phases = phaseSchema.options;
            write({ ...state, phase: phases[phases.indexOf(phase) + 1]! });
          }
        }).finally(() => { running = undefined; });
        return running;
      },
      close(): Promise<void> {
        if (!closing) closing = Promise.resolve().then(async () => {
          try { await running?.catch(() => {}); }
          finally { closed = true; try { database.close(); } finally { lock.close(); } }
        });
        return closing;
      },
    };
  } catch (error) { try { db?.close(); } finally { lock.close(); } throw error; }
}
