import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { desktopRehearsalEnv } from '../../../scripts/desktop-release/rehearsal/page.mjs';

assert(process.platform === 'win32' && process.arch === 'x64' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  process.env.GITHUB_REPOSITORY === 'opencore-x/lucidity' && process.env.GITHUB_EVENT_NAME === 'pull_request');

const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', 'src/updates/windowsScheduler.integration.ts'], {
  cwd: new URL('../', import.meta.url), env: desktopRehearsalEnv(), encoding: 'utf8',
});
for (const line of (result.stdout ?? '').split(/\r?\n/)) {
  if (/^(?:# )?windows-scheduler-fixture (read-only|registration|readback|foreign|cleanup) (started|verified)$/.test(line))
    console.log(line);
}
if (result.status !== 0) {
  console.error('Windows scheduler fixture failed.');
  process.exitCode = 1;
}
