import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { open, mkdir, readFile, realpath, rename, rm, link } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
import { z } from 'zod';
import { compareDaemonVersions } from '@lucidity/shared';
import { DaemonLease } from '../daemonLease.js';
import { UpdateBootstrapSchema, type UpdateBootstrap } from './bootstrapConfig.js';
import { acceptBootstrapCatalog, assertBootstrapRuntime } from './bootstrap.js';
import { UpdateJournal } from './journal.js';
import { owned, readMetadata, withInstallationStore } from './installationStore.js';
import { prepareDaemonRuntime, preparedDaemonRuntime } from './installer.js';

const absolute = z.string().min(1).refine(value => isAbsolute(value) && !/[\0\r\n]/.test(value));
export const BootstrapUpgradeSchema = z.object({
  schema: z.literal(1), currentConfig: absolute, previousNode: absolute, candidate: UpdateBootstrapSchema,
}).strict();
const ReceiptSchema = z.object({
  schema: z.literal(1), oldConfig: UpdateBootstrapSchema, nextConfig: UpdateBootstrapSchema,
  currentConfig: absolute, nextConfigPath: absolute, previousNode: absolute, nextNode: absolute,
  servicePath: absolute, oldService: z.string().max(32_000), nextService: z.string().max(32_000),
}).strict();
type Receipt = z.infer<typeof ReceiptSchema>;
type Options = {
  daemonDirectory: string; servicePath: string;
  serviceEncoding?: 'utf8' | 'utf16le';
  /** Must reject loaded jobs, not merely jobs whose current process is stopped. */
  assertUnloaded(): Promise<void>;
  definition(node: string, supervisorEntry: string, configPath: string): string;
  fetch?: typeof fetch;
};
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const encode = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

async function syncDirectory(path: string) {
  if (process.platform === 'win32') return; // Windows cannot open directories for fsync.
  const directory = await open(path, 'r');
  try { await directory.sync(); } finally { await directory.close(); }
}

async function privateDirectory(path: string) {
  await owned(path, true);
  if (await realpath(path) !== path) throw Error('Bootstrap migration directory must be canonical and not a link');
}

async function textFile(path: string, limit = 64 * 1024, encoding: BufferEncoding = 'utf8') {
  if ((await owned(path, false)).size > limit) throw Error('Bootstrap upgrade file exceeds size limit');
  return readFile(path, encoding);
}

/** Local executable paths are operator-provisioned, never supplied by a feed or renderer. */
async function toolVersions(node: string, npmCli: string) {
  await owned(node, false); await owned(npmCli, false);
  const env: NodeJS.ProcessEnv = {};
  for (const name of ['HOME', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'PATH'])
    if (process.env[name] !== undefined) env[name] = process.env[name];
  const run = async (args: string[]) => (await promisify(execFile)(node, args,
    { env, timeout: 15_000, maxBuffer: 4096, windowsHide: true })).stdout.trim();
  const nodeVersion = (await run(['--version'])).replace(/^v/, '');
  const npmVersion = await run([npmCli, '--version']);
  if (![nodeVersion, npmVersion].every(value => /^\d+\.\d+\.\d+$/.test(value)))
    throw Error('Expected released Node and npm versions');
  return { nodeVersion, npmVersion };
}

async function exclusiveFile(path: string, contents: string, encoding: BufferEncoding = 'utf8') {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, 'wx', 0o600);
    try { await file.writeFile(contents, encoding); await file.sync(); } finally { await file.close(); }
    // Publish complete bytes without overwriting another receipt. A crash during
    // writing leaves only an unused temporary, so the same request can retry.
    try { await link(temporary, path); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || await textFile(path, undefined, encoding) !== contents) throw error;
    }
  } finally { await rm(temporary, { force: true }); }
}

async function replaceDefinition(path: string, expected: string, next: string, options: Options) {
  const read = () => textFile(path, undefined, options.serviceEncoding);
  if (await read() !== expected) throw Error('Updater definition changed; no replacement performed');
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await exclusiveFile(temporary, next, options.serviceEncoding);
    await options.assertUnloaded();
    if (await read() !== expected) throw Error('Updater definition changed; no replacement performed');
    await rename(temporary, path);
    await syncDirectory(dirname(path));
  } finally { await rm(temporary, { force: true }); }
}

function validateChange(old: UpdateBootstrap, next: UpdateBootstrap) {
  if (old.directory !== next.directory || old.channel !== next.channel || old.feedUrl !== next.feedUrl ||
      !isDeepStrictEqual(old.keys, next.keys)) throw Error('Bootstrap upgrade cannot change installation, channel or trust');
  if (compareDaemonVersions(next.release.version, old.release.version) < 0 ||
      next.release.stateEpoch !== old.release.stateEpoch || next.release.updateProtocol !== old.release.updateProtocol)
    throw Error('Bootstrap downgrade, state migration or protocol migration requires a separate recovery strategy');
}

function assertJournalCompatible(journal: UpdateJournal, config: UpdateBootstrap, nodeVersion: string) {
  const state = journal.read();
  if (state.pending) throw Error('Finish or recover the pending daemon update before bootstrap migration');
  if (state.policy?.schema !== 2) throw Error('Bootstrap migration requires an enrolled release catalog');
  for (const installed of [state.current, state.previous].filter(value => value !== null)) {
    const release = state.policy.daemons.find(value => value.artifact.version === installed.version)?.artifact;
    if (!release || !release.platforms.includes(`${process.platform}-${process.arch}` as typeof release.platforms[number]) ||
        release.stateEpoch !== config.release.stateEpoch || installed.stateEpoch !== config.release.stateEpoch ||
        release.updateProtocol !== config.release.updateProtocol || compareDaemonVersions(nodeVersion, release.nodeMinimum) < 0)
      throw Error('Replacement bootstrap cannot run the current daemon and its rollback runtime');
  }
}

async function readBootstrapReceipt(receiptPath: string, servicePath: string) {
  const receipt = ReceiptSchema.parse(await readMetadata(receiptPath));
  validateChange(receipt.oldConfig, receipt.nextConfig);
  const request = { schema: 1, currentConfig: receipt.currentConfig, previousNode: receipt.previousNode, candidate: receipt.nextConfig };
  const id = digest(encode({ request, nextNode: receipt.nextNode, oldService: receipt.oldService }));
  const directory = join(receipt.oldConfig.directory, 'bootstrap-upgrades', id);
  if (resolve(receiptPath) !== join(directory, 'receipt.json') || receipt.nextConfigPath !== join(directory, 'bootstrap.json') ||
      receipt.servicePath !== servicePath) throw Error('Bootstrap receipt belongs to another installation');
  await privateDirectory(receipt.oldConfig.directory); await privateDirectory(directory);
  return receipt;
}

function migrationReceipt(request: z.infer<typeof BootstrapUpgradeSchema>, old: UpdateBootstrap, options: Options) {
  const store = join(old.directory, 'runtimes');
  const oldService = options.definition(request.previousNode,
    join(store, old.release.version, 'runtime/dist/updateService.js'), request.currentConfig);
  const id = digest(encode({ request, nextNode: process.execPath, oldService }));
  const directory = join(old.directory, 'bootstrap-upgrades', id);
  const nextConfigPath = join(directory, 'bootstrap.json');
  const nextService = options.definition(process.execPath,
    join(store, request.candidate.release.version, 'runtime/dist/updateService.js'), nextConfigPath);
  const receipt: Receipt = ReceiptSchema.parse({ schema: 1, oldConfig: old, nextConfig: request.candidate,
    currentConfig: request.currentConfig, nextConfigPath, previousNode: request.previousNode,
    nextNode: process.execPath, servicePath: options.servicePath, oldService, nextService });
  return { receipt, directory, receiptPath: join(directory, 'receipt.json') };
}

async function persistReceipt(receipt: Receipt, directory: string, receiptPath: string) {
  await mkdir(dirname(directory), { recursive: true, mode: 0o700 }); await privateDirectory(dirname(directory));
  await mkdir(directory, { recursive: true, mode: 0o700 }); await privateDirectory(directory);
  await exclusiveFile(receipt.nextConfigPath, encode(receipt.nextConfig));
  await exclusiveFile(receiptPath, encode(receipt));
  await syncDirectory(directory); await syncDirectory(dirname(directory)); await syncDirectory(receipt.oldConfig.directory);
}

function migrationHash(receipt: Receipt, options: Options) {
  // Include destinations outside the receipt, so a resumed helper cannot adopt
  // a different daemon ownership directory or decode the service differently.
  return digest(encode({ receipt, daemonDirectory: absolute.parse(options.daemonDirectory),
    serviceEncoding: options.serviceEncoding ?? 'utf8' }));
}

/** Save recovery data BEFORE the helper drains the service. A receipt describes
 * an immutable migration, not completed preparation or permission to launch.
 * Only the installation-store lock is taken, so the old supervisor may still
 * own its journal/daemon leases. No feed, executable, OS service or journal is
 * changed. Actual migration and rollback revalidate under their own leases. */
export async function prepareBootstrapUpgrade(input: unknown, options: Options) {
  const request = BootstrapUpgradeSchema.parse(input);
  const old = UpdateBootstrapSchema.parse(await readMetadata(request.currentConfig));
  validateChange(old, request.candidate); assertBootstrapRuntime(request.candidate);
  await privateDirectory(old.directory);
  await owned(join(old.directory, 'journal/updates.sqlite'), false);
  const { receipt, directory, receiptPath } = migrationReceipt(request, old, options);
  const requestHash = migrationHash(receipt, options);
  await privateDirectory(join(old.directory, 'runtimes'));
  await withInstallationStore(join(old.directory, 'runtimes'), 'managed', async lease => {
    const runtime = await preparedDaemonRuntime(lease.root, old.release);
    const installed = await lease.inspect(old.release.version);
    if (installed.receipt?.artifact !== old.release.integrity)
      throw Error('Previous bootstrap runtime provenance differs from its release');
    await owned(join(runtime.cwd, 'dist/updateService.js'), false);
    const current = await textFile(options.servicePath, undefined, options.serviceEncoding);
    if (current !== receipt.oldService && current !== receipt.nextService)
      throw Error('Existing updater definition differs from the expected installation');
    if (current === receipt.nextService && !isDeepStrictEqual(await readBootstrapReceipt(receiptPath, options.servicePath), receipt))
      throw Error('Existing migration receipt differs');
    if (!isDeepStrictEqual(UpdateBootstrapSchema.parse(await readMetadata(request.currentConfig)), old))
      throw Error('Original bootstrap changed during preparation');
    await persistReceipt(receipt, directory, receiptPath);
    await lease.assertLocked();
  });
  return { configPath: receipt.nextConfigPath, receiptPath, previous: receipt.oldService, candidate: receipt.nextService, requestHash };
}

/** Bind real migration effects to the requestHash saved in the helper intent.
 * Recovery reads existing data; it never prepares or repairs a missing receipt.
 * Call outside stoppedOwnership: these effects acquire journal/daemon leases. */
export async function bootstrapUpgradeOperations(input: unknown, receiptPath: string, options: Options, requestHash: string) {
  if (receiptPath !== resolve(receiptPath)) throw Error('Bootstrap receipt path must be canonical');
  const request = BootstrapUpgradeSchema.parse(input);
  const savedOptions = { ...options };
  const receipt = await readBootstrapReceipt(receiptPath, savedOptions.servicePath);
  if (migrationHash(receipt, savedOptions) !== requestHash ||
      !isDeepStrictEqual(migrationReceipt(request, receipt.oldConfig, savedOptions).receipt, receipt))
    throw Error('Bootstrap migration differs from the immutable replacement intent');
  async function unchanged() {
    if (!isDeepStrictEqual(await readBootstrapReceipt(receiptPath, savedOptions.servicePath), receipt))
      throw Error('Bootstrap migration receipt changed');
  }
  return {
    previous: receipt.oldService, candidate: receipt.nextService,
    async replace() {
      await unchanged();
      const result = await upgradeBootstrap(request, savedOptions, { receiptPath, requestHash });
      if (result.receiptPath !== receiptPath) throw Error('Bootstrap migration returned another receipt');
      await unchanged();
    },
    async restore() {
      await unchanged();
      await rollbackBootstrap(receiptPath, savedOptions, requestHash);
      await unchanged();
    },
    async assertPrepared(version: 'previous' | 'candidate') {
      await unchanged();
      await assertPreparedBootstrap(request, receiptPath, version, savedOptions);
    },
  };
}

/** Pre-launch callback for the replacement adapter, using operator-provisioned
 * request/options. Caller holds stopped ownership through registration; do not
 * reacquire journal/daemon leases here. This validates preparation, not current
 * feed approval or readiness: normal supervisor startup still enforces those.
 * Never repairs configs, downloads a runtime, or changes the service definition.
 */
export async function assertPreparedBootstrap(input: unknown, receiptPath: string, version: 'previous' | 'candidate',
  options: Pick<Options, 'servicePath' | 'serviceEncoding' | 'definition'>) {
  if (version !== 'previous' && version !== 'candidate') throw Error('Unknown bootstrap selection');
  const request = BootstrapUpgradeSchema.parse(input);
  const receipt = await readBootstrapReceipt(receiptPath, options.servicePath);
  if (!isDeepStrictEqual(request, { schema: 1, currentConfig: receipt.currentConfig,
    previousNode: receipt.previousNode, candidate: receipt.nextConfig }) || receipt.nextNode !== process.execPath)
    throw Error('Bootstrap receipt differs from the provisioned replacement request');
  const previous = version === 'previous';
  const config = previous ? receipt.oldConfig : receipt.nextConfig;
  const configPath = previous ? receipt.currentConfig : receipt.nextConfigPath;
  const node = previous ? receipt.previousNode : receipt.nextNode;
  const configsMatch = async () => isDeepStrictEqual(UpdateBootstrapSchema.parse(await readMetadata(receipt.currentConfig)), receipt.oldConfig) &&
    (previous || isDeepStrictEqual(UpdateBootstrapSchema.parse(await readMetadata(configPath)), config));
  if (!await configsMatch())
    throw Error('Prepared bootstrap configuration has changed');
  const expected = previous ? receipt.oldService : receipt.nextService;
  const store = join(config.directory, 'runtimes');
  await privateDirectory(store); await privateDirectory(join(store, '.maintenance'));
  await owned(join(store, '.maintenance/daemon-owner.sqlite'), false);
  await withInstallationStore(store, 'managed', async lease => {
    const runtime = await preparedDaemonRuntime(lease.root, config.release);
    const installation = await lease.inspect(config.release.version);
    if (installation.receipt?.artifact !== config.release.integrity)
      throw Error('Prepared bootstrap runtime provenance differs from its release');
    const entry = join(runtime.cwd, 'dist/updateService.js');
    await owned(entry, false);
    if (options.definition(node, entry, configPath) !== expected ||
        await textFile(options.servicePath, undefined, options.serviceEncoding) !== expected)
      throw Error('Prepared updater definition has changed');
    const versions = await toolVersions(node, config.npmCli);
    assertBootstrapRuntime(config, undefined, versions.nodeVersion);
    // Tool inspection is asynchronous. Revalidate the inputs immediately before
    // handing control back to registration/launch.
    if (!isDeepStrictEqual(await readBootstrapReceipt(receiptPath, options.servicePath), receipt) ||
        !await configsMatch() ||
        await textFile(options.servicePath, undefined, options.serviceEncoding) !== expected)
      throw Error('Prepared bootstrap changed during validation');
    await lease.assertLocked();
  });
  return expected;
}

/** Stage a new supervisor with an operator-provisioned Node/npm, then atomically switch
 * an unloaded service definition. Never reset the daemon journal or start/stop a service. */
export async function upgradeBootstrap(input: unknown, options: Options,
  expected?: { receiptPath: string; requestHash: string }) {
  const request = BootstrapUpgradeSchema.parse(input), next = request.candidate;
  const old = UpdateBootstrapSchema.parse(JSON.parse(await textFile(request.currentConfig)));
  validateChange(old, next); assertBootstrapRuntime(next);
  await privateDirectory(old.directory);
  // Do not create a fresh journal and accidentally turn an upgrade into a new installation.
  await owned(join(old.directory, 'journal/updates.sqlite'), false);
  const owner = new DaemonLease(join(old.directory, 'bootstrap-upgrade-owner'));
  let daemon: DaemonLease | undefined, journal: UpdateJournal | undefined;
  try {
    await options.assertUnloaded();
    journal = new UpdateJournal(join(old.directory, 'journal'), { ...old.release, channel: old.channel });
    daemon = new DaemonLease(options.daemonDirectory);
    const previous = await toolVersions(request.previousNode, old.npmCli);
    const replacement = await toolVersions(process.execPath, next.npmCli);
    if (replacement.nodeVersion !== process.versions.node) throw Error('Replacement Node changed while migration was running');
    if (compareDaemonVersions(replacement.nodeVersion, previous.nodeVersion) < 0 ||
        compareDaemonVersions(replacement.npmVersion, previous.npmVersion) < 0)
      throw Error('Bootstrap upgrade cannot downgrade Node or npm');
    assertJournalCompatible(journal, next, replacement.nodeVersion);
    if (compareDaemonVersions(next.release.version, journal.read().current.version) < 0 ||
        journal.read().failedVersions.includes(next.release.version))
      throw Error('Replacement supervisor must not precede the current daemon or use a quarantined release');
    const activeJournal = journal;
    return await withInstallationStore(join(old.directory, 'runtimes'), 'managed', async lease => {
      const previousRuntime = await preparedDaemonRuntime(lease.root, old.release);
      await lease.inspect(old.release.version);
      await owned(join(previousRuntime.cwd, 'dist/updateService.js'), false);
      const { receipt, directory, receiptPath } = migrationReceipt(request, old, options);
      // Compare the freshly read installation under ownership, before fetching,
      // publishing recovery files or changing its definition. A matching old
      // service/config pair may belong to a newer, unrelated installation.
      if (expected && (expected.receiptPath !== receiptPath || expected.requestHash !== migrationHash(receipt, options)))
        throw Error('Bootstrap migration differs from the immutable replacement intent');
      const { nextConfigPath, oldService, nextService } = receipt;
      const installed = await textFile(options.servicePath, undefined, options.serviceEncoding);
      if (installed !== oldService && installed !== nextService) throw Error('Existing updater definition differs from the expected installation');
      if (installed === nextService && !isDeepStrictEqual(await readMetadata(receiptPath), receipt))
        throw Error('Existing migration receipt differs');
      await acceptBootstrapCatalog(next, activeJournal, options);
      assertJournalCompatible(activeJournal, next, replacement.nodeVersion);
      const runtime = await prepareDaemonRuntime(next.release, lease.root, { npmCli: next.npmCli, fetch: options.fetch, lease });
      await owned(join(runtime.cwd, 'dist/updateService.js'), false);
      await acceptBootstrapCatalog(next, activeJournal, options);
      await persistReceipt(receipt, directory, receiptPath);
      if (!isDeepStrictEqual(UpdateBootstrapSchema.parse(JSON.parse(await textFile(request.currentConfig))), old))
        throw Error('Original bootstrap changed during migration');
      await replaceDefinition(options.servicePath, installed, nextService, options);
      return { configPath: nextConfigPath, receiptPath, nodeVersion: replacement.nodeVersion, npmVersion: replacement.npmVersion };
    });
  } finally { daemon?.close(); journal?.close(); owner.close(); }
}

/** Restore only the saved executable configuration. Never rewind replay protection,
 * enrollment, queued work, identity or the daemon's persisted state. */
export async function rollbackBootstrap(receiptPath: string, options: Options, expectedRequestHash?: string) {
  const receipt = await readBootstrapReceipt(receiptPath, options.servicePath);
  if (expectedRequestHash !== undefined && migrationHash(receipt, options) !== expectedRequestHash)
    throw Error('Bootstrap rollback differs from the immutable replacement intent');
  const config = receipt.oldConfig;
  await owned(join(config.directory, 'journal/updates.sqlite'), false);
  const owner = new DaemonLease(join(config.directory, 'bootstrap-upgrade-owner'));
  let daemon: DaemonLease | undefined, journal: UpdateJournal | undefined;
  try {
    await options.assertUnloaded();
    journal = new UpdateJournal(join(config.directory, 'journal'), { ...config.release, channel: config.channel });
    daemon = new DaemonLease(options.daemonDirectory);
    const previous = await toolVersions(receipt.previousNode, config.npmCli);
    assertJournalCompatible(journal, config, previous.nodeVersion);
    if (!isDeepStrictEqual(UpdateBootstrapSchema.parse(JSON.parse(await textFile(receipt.currentConfig))), config))
      throw Error('Saved bootstrap configuration has changed');
    await withInstallationStore(join(config.directory, 'runtimes'), 'managed', async lease => {
      const runtime = await preparedDaemonRuntime(lease.root, config.release);
      await lease.inspect(config.release.version);
      const oldService = options.definition(receipt.previousNode, join(runtime.cwd, 'dist/updateService.js'), receipt.currentConfig);
      const nextService = options.definition(receipt.nextNode, join(lease.slot(receipt.nextConfig.release.version), 'runtime/dist/updateService.js'), receipt.nextConfigPath);
      if (oldService !== receipt.oldService || nextService !== receipt.nextService) throw Error('Saved service definition has changed');
      const current = await textFile(options.servicePath, undefined, options.serviceEncoding);
      if (current !== oldService && current !== nextService) throw Error('Updater definition changed; refusing rollback');
      await replaceDefinition(options.servicePath, current, oldService, options);
    });
    return receipt.currentConfig;
  } finally { daemon?.close(); journal?.close(); owner.close(); }
}
