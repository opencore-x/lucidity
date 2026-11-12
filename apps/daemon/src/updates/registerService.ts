import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import type { ServiceCommand, UpdateServicePlan } from './servicePlan.js';

const execute = ({ command, args }: ServiceCommand) => {
  execFileSync(command, args, { stdio: 'pipe', timeout: 30_000, windowsHide: true });
};

/** Never overwrite a different installation or restart a running service. */
export async function registerUpdateService(plan: UpdateServicePlan, run: (command: ServiceCommand) => void = execute) {
  const files = [...(plan.supportFiles ?? []), { path: plan.path, contents: plan.contents, encoding: plan.encoding }];
  for (const file of files) {
    try {
      if (await readFile(file.path, file.encoding ?? 'utf8') !== file.contents) throw new Error('Existing updater service differs; refusing to overwrite it');
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  for (const file of files) {
    await mkdir(dirname(file.path), { recursive: true, mode: 0o700 });
    try { await writeFile(file.path, file.contents, { mode: 0o600, flag: 'wx', encoding: file.encoding ?? 'utf8' }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (await readFile(file.path, file.encoding ?? 'utf8') !== file.contents) throw new Error('Existing updater service differs; refusing to overwrite it');
    }
  }
  for (const command of plan.register) run(command);
}
