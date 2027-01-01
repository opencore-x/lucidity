import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { desktopRehearsalEnv } from '../../../scripts/desktop-release/rehearsal/page.mjs';

assert(process.platform === 'win32' && process.arch === 'x64' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  process.env.GITHUB_REPOSITORY === 'opencore-x/lucidity' && process.env.GITHUB_EVENT_NAME === 'pull_request');

// Run the node:test file directly. The outer deadline must cover the process
// that actually exercises Task Scheduler, even if its own event loop stalls.
const child = spawn(process.execPath, ['--import', 'tsx', 'src/updates/windowsScheduler.integration.ts'], {
  cwd: new URL('../', import.meta.url), env: desktopRehearsalEnv(), stdio: ['ignore', 'pipe', 'ignore'], timeout: 120_000,
});
const phases = ['read-only', 'registration', 'readback', 'foreign', 'cleanup'];
const remaining = phases.flatMap(phase => ['started', 'verified'].map(state => `windows-scheduler-fixture ${phase} ${state}`));
child.on('error', () => { process.exitCode = 1; });
createInterface({ input: child.stdout }).on('line', line => {
  const marker = line.replace(/^# /, '');
  if (!remaining.includes(marker)) return;
  console.log(marker);
  // A failed probe can still run cleanup. Keep showing its progress without
  // allowing a later checkpoint to stand in for the one that never completed.
  if (marker === remaining[0]) remaining.shift();
});
child.once('close', code => {
  if (code === 0 && !remaining.length && !process.exitCode) return;
  console.error(child.killed ? 'Windows scheduler fixture timed out.' : 'Windows scheduler fixture failed.');
  if (remaining.length) console.error('First missing checkpoint:', remaining[0]);
  process.exitCode = 1;
});
