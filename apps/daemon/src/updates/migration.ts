import { readFile, writeFile, rename, lstat, mkdir, copyFile, unlink } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import { DaemonLease } from '../daemonLease.js';

const MigrationSchema = z.object({
  schema: z.literal(1), configPath: z.string(), legacyPath: z.string(), digest: z.string(),
  phase: z.enum(['saved', 'detached', 'installing', 'registered', 'restored']),
}).strict();

/** A stopped standalone installation can migrate without discarding its service definition.
 * A loaded legacy daemon has no authenticated drain contract, so it requires attention.
 * Never infer idle from PID existence, an empty queue display or a health response. */
export async function migrateStandalone(options: {
  directory: string; configPath: string; legacyPath: string; daemonDirectory: string;
  legacyLoaded(): Promise<boolean>; managedLoaded(): Promise<boolean>;
  managedDefinitionExists(): Promise<boolean>;
  prepare(): Promise<void>; install(): Promise<string>;
  drainLegacy?: () => Promise<void>;
  validateLegacy?: (contents: Buffer) => Promise<void>;
  verifyManaged?: () => Promise<unknown>;
}): Promise<string> {
  await mkdir(options.directory, { recursive: true, mode: 0o700 });
  const owner = new DaemonLease(join(options.directory, 'migration-owner'));
  const journalPath = join(options.directory, 'migration.json'), backup = join(options.directory, 'standalone.plist');
  const save = async (state: z.infer<typeof MigrationSchema>) => {
    await writeFile(`${journalPath}.tmp`, JSON.stringify(state), { mode: 0o600, flush: true });
    await rename(`${journalPath}.tmp`, journalPath);
  };
  try {
    let state: z.infer<typeof MigrationSchema> | undefined;
    try { state = MigrationSchema.parse(JSON.parse(await readFile(journalPath, 'utf8'))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (state && (state.configPath !== options.configPath || state.legacyPath !== options.legacyPath))
      throw new Error('Standalone migration belongs to another installation');
    const legacyLoaded = await options.legacyLoaded();
    if (legacyLoaded && !options.drainLegacy)
      throw new Error('The standalone daemon cannot prove a safe drain boundary. Finish active work and stop its service, then retry migration. No service was stopped.');
    if (await options.managedLoaded()) {
      if (legacyLoaded) throw new Error('Both standalone and managed services are registered');
      if (state?.phase === 'installing' || state?.phase === 'registered') {
        await options.verifyManaged?.();
        await save({ ...state, phase: 'registered' });
        return 'Managed service is registered. Check its live readiness before running saved commands.';
      }
      throw new Error('A managed service already owns this computer; inspect it before migrating');
    }
    if (await options.managedDefinitionExists() && (!state || !['installing', 'registered'].includes(state.phase)))
      throw new Error('An unrelated managed service definition exists; inspect it before migrating');
    // Verify published metadata and stage through the existing bootstrap, before detaching anything.
    await options.prepare();
    if (await options.legacyLoaded()) {
      if (!options.drainLegacy) throw new Error('Standalone service started during preparation');
      await options.drainLegacy();
    }
    // A completed migration may need registration retried after an unload. Keep
    // that durable boundary: a failed retry must not resurrect the old service.
    const registered = state?.phase === 'registered';
    let lease: DaemonLease | undefined;
    try {
      lease = new DaemonLease(options.daemonDirectory);
      const legacy = await lstat(options.legacyPath).catch(error => {
        if (error.code === 'ENOENT' && state && ['saved', 'detached', 'installing', 'registered'].includes(state.phase)) return undefined;
        throw error;
      });
      if (legacy && (!legacy.isFile() || legacy.isSymbolicLink())) throw new Error('Expected a regular standalone service definition');
      if (legacy && registered) throw new Error('Standalone definition reappeared after completed migration; inspect it before retrying');
      const contents = await readFile(legacy ? options.legacyPath : backup);
      if (legacy) await options.validateLegacy?.(contents);
      const digest = createHash('sha256').update(contents).digest('hex');
      if (state && state.digest !== digest) throw new Error('Standalone service changed during migration');
      state ??= { schema: 1, configPath: options.configPath, legacyPath: options.legacyPath, digest, phase: 'saved' };
      try { await writeFile(backup, contents, { flag: 'wx', mode: 0o600, flush: true }); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || !(await readFile(backup)).equals(contents)) throw error;
      }
      if (!registered) await save({ ...state, phase: 'saved' });
      if (await options.legacyLoaded() || await options.managedLoaded()) throw new Error('Service ownership changed during migration');
      if (legacy) await unlink(options.legacyPath);
      if (!registered) await save({ ...state, phase: 'detached' });
    } finally { lease?.close(); }
    // installUpdateService reacquires the daemon lease and revalidates the signed catalog.
    if (!registered) await save({ ...state!, phase: 'installing' });
    try {
      const result = await options.install();
      await save({ ...state!, phase: 'registered' });
      return result;
    } catch (error) {
      // Registration may have started a healthy service before the caller lost its reply.
      // Never stop it or restore a competing service in that uncertain window.
      // An unloaded definition can still start at the next login. Do not restore
      // the standalone definition alongside a partially registered supervisor.
      if (!registered && !await options.managedLoaded() && !await options.managedDefinitionExists()) {
        const stopped = new DaemonLease(options.daemonDirectory);
        try {
          if (createHash('sha256').update(await readFile(backup)).digest('hex') !== state!.digest)
            throw new Error('Saved standalone service changed; manual recovery required');
          await copyFile(backup, options.legacyPath, constants.COPYFILE_EXCL); // Exclusive: preserve any concurrent replacement.
          await save({ ...state!, phase: 'restored' });
        } finally { stopped.close(); }
      }
      throw error;
    }
  } finally { owner.close(); }
}
