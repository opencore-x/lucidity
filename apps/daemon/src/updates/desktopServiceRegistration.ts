import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assertMacJobDefinition, macJob, STANDALONE_LABEL } from './desktopMacService.js';
import { assertLinuxUnitAbsent, linuxUnitProperties } from './linuxServiceInspection.js';
import { owned } from './installationStore.js';
import { UPDATE_SERVICE_LABEL, UPDATE_SERVICE_UNIT, type ServiceCommand, type UpdateServicePlan } from './servicePlan.js';
import { windowsTaskState } from './windowsBootstrapService.js';

export async function fileExists(path: string) {
  try { await owned(path, false); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}

type Registration = { registered: boolean; start: ServiceCommand[] };
export async function desktopServiceRegistration(options: {
  platform: string; home: string; uid: number; plan: UpdateServicePlan; args: string[];
  powershell?: string; taskName?: string;
  run?: (command: string, args: string[]) => Promise<string>;
}): Promise<Registration> {
  const { platform, home, uid, plan, args, run } = options;
  const absent = { registered: false, start: [plan.start] };
  const present = { registered: true, start: [] };
  const files = [...(plan.supportFiles ?? []), plan];
  const matches = await Promise.all(files.map(async file => {
    if (!await fileExists(file.path)) return false;
    if (await readFile(file.path, file.encoding ?? 'utf8') !== file.contents)
      throw new Error('Existing updater service differs. Review its definition before retrying.');
    return true;
  }));
  const requireDefinition = () => {
    if (matches.includes(false)) throw new Error('Registered updater is missing its verified service definition.');
  };

  if (platform === 'darwin') {
    if (await macJob(uid, STANDALONE_LABEL, run) !== undefined ||
        await fileExists(join(home, 'Library/LaunchAgents', `${STANDALONE_LABEL}.plist`)))
      throw new Error('Standalone launchd service must complete migration before starting the updater.');
    const output = await macJob(uid, UPDATE_SERVICE_LABEL, run);
    if (output === undefined) return absent;
    requireDefinition();
    assertMacJobDefinition(output, plan.path, args);
    if (/^\s*pid = [1-9]\d*$/m.test(output)) return present;
    return { registered: true, start: [{ command: '/bin/launchctl', args: ['kickstart', `gui/${uid}/${UPDATE_SERVICE_LABEL}`] }] };
  }

  if (platform === 'linux') {
    const inspect = run && (async (command: string, args: string[]) => ({ stdout: await run(command, args) }));
    if (await fileExists(join(home, '.config/systemd/user/lucidity-daemon.service')))
      throw new Error('Review the standalone Linux unit before starting the updater.');
    await assertLinuxUnitAbsent('lucidity-daemon.service', inspect);
    const fields = await linuxUnitProperties(UPDATE_SERVICE_UNIT,
      'Id,LoadState,ActiveState,SubState,FragmentPath,DropInPaths,NeedDaemonReload,UnitFileState', inspect);
    const value = (key: string) => fields.find(line => line.startsWith(key + '='))?.slice(key.length + 1);
    if (value('Id') === UPDATE_SERVICE_UNIT && value('LoadState') === 'not-found' &&
        value('ActiveState') === 'inactive' && value('SubState') === 'dead') return absent;
    requireDefinition();
    if (value('Id') !== UPDATE_SERVICE_UNIT || value('LoadState') !== 'loaded' ||
        value('FragmentPath') !== plan.path || value('DropInPaths') || value('NeedDaemonReload') !== 'no')
      throw new Error('Loaded Linux updater does not match the saved Lucidity definition.');
    if (value('ActiveState') === 'active' && value('UnitFileState') === 'enabled') return present;
    if (!['active', 'inactive', 'failed', 'activating'].includes(value('ActiveState') ?? ''))
      throw new Error('Linux updater service is transitioning. Retry after it settles.');
    return { registered: true, start: [plan.start] };
  }

  if (platform !== 'win32' || !options.powershell || !options.taskName)
    throw new Error('Unsupported updater service platform.');
  const task = await windowsTaskState(options.powershell, options.taskName, plan.path, run);
  if (!task.registered && !task.running) return absent;
  requireDefinition();
  if (!task.registered || !task.matches)
    throw new Error('Existing Windows updater task does not match the saved Lucidity definition.');
  const start: ServiceCommand[] = [];
  if (!task.enabled) start.push({ command: plan.start.command, args: ['/Change', '/TN', options.taskName, '/Enable'] });
  if (!task.running) start.push(plan.start);
  return { registered: true, start };
}
