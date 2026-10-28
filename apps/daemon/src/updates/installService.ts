import { mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { CONFIG_DIR, LOGS_DIR, loadConfig } from '../config.js';
import { DaemonLease } from '../daemonLease.js';
import { readUpdateBootstrap } from './bootstrapConfig.js';
import { preparedDaemonRuntime } from './installer.js';
import { UpdateJournal } from './journal.js';
import { updateServicePlan, UPDATE_SERVICE_LABEL, UPDATE_SERVICE_UNIT, type ServiceCommand, type UpdateServicePlan } from './servicePlan.js';

const execute = ({ command, args }: ServiceCommand) => {
  execFileSync(command, args, { stdio: 'pipe', timeout: 30_000, windowsHide: true });
};

/** Never overwrite a different installation or restart a running service. */
export async function registerUpdateService(plan: UpdateServicePlan, run: (command: ServiceCommand) => void = execute) {
  await mkdir(dirname(plan.path), { recursive: true, mode: 0o700 });
  try { await writeFile(plan.path, plan.contents, { mode: 0o600, flag: 'wx' }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    if (await readFile(plan.path, 'utf8') !== plan.contents) throw new Error('Existing updater service differs; refusing to overwrite it');
  }
  for (const command of plan.register) run(command);
}

export async function installUpdateService(configPath: string) {
  const config = readUpdateBootstrap(configPath);
  if (resolve(configPath) !== join(resolve(config.directory), 'bootstrap.json')) throw new Error('Install from the prepared bootstrap.json');
  loadConfig(); // Pairing must already have completed through ordinary setup.
  const runtime = await preparedDaemonRuntime(join(config.directory, 'runtimes'), config.release);
  if (!(await stat(join(runtime.cwd, 'dist/updateService.js'))).isFile()) throw new Error('Prepared package has no updater entry');
  const uid = process.getuid?.() ?? 0;
  const plan = updateServicePlan({ platform: process.platform, home: homedir(), node: process.execPath,
    supervisorEntry: join(runtime.cwd, 'dist/updateService.js'), configPath: resolve(configPath), logs: LOGS_DIR, uid });
  const loaded = (command: ServiceCommand) => { try { execute(command); return true; } catch { return false; } };
  if (process.platform === 'darwin' && loaded({ command: 'launchctl', args: ['print', `gui/${uid}/my.lucidity.daemon`] }))
    throw new Error('The existing Lucidity agent is loaded. Finish active work and uninstall that agent before installing the updater');
  const running = process.platform === 'darwin'
    ? { command: 'launchctl', args: ['print', `gui/${uid}/${UPDATE_SERVICE_LABEL}`] }
    : { command: 'systemctl', args: ['--user', 'is-active', '--quiet', UPDATE_SERVICE_UNIT] };
  if (loaded(running)) throw new Error('The updater service is already running; no restart performed');
  const journal = new UpdateJournal(join(config.directory, 'journal'), { version: config.release.version, stateEpoch: config.release.stateEpoch, channel: config.channel });
  let lease: DaemonLease | undefined;
  try {
    lease = new DaemonLease(CONFIG_DIR);
    await mkdir(LOGS_DIR, { recursive: true, mode: 0o700 });
    await registerUpdateService(plan);
  } finally { lease?.close(); journal.close(); }
  // The child rechecks the daemon ownership lock after this registration boundary.
  execute(plan.start);
  return plan.path;
}
