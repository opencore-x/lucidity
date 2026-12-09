#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { firstErrorLine, workspaceBuild } from './refresh-build.mjs';
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log(`Usage: pnpm daemon:reload [--prepare-only] [--archive FILE]
       pnpm daemon:reload --activate
       pnpm daemon:reload --inventory | --cleanup
Optional: --protect SLOT (repeatable), --reference-file FILE (repeatable),
          --adopt-rollback-receipt FILE (completed legacy activation receipt).
Refresh builds every package the daemon bundles, packs this checkout, prepares an
isolated content-addressed installation, drains work, verifies activation, retains
rollback, then cleans. It ends with "daemon <installation> active, pid <pid>", or
with the first real error and a non-zero exit. Leave the checkout alone while it packs:
a change is reported by file name.
If activation is cut off by its own restart (a shell started by the daemon is ended with
it), run pnpm daemon:reload again from a new session: it finishes the earlier activation
first. --prepare-only never restarts anything.
Legacy daemons without the drain API are prepared only; stop the service after
finishing work once, then run --activate. No kickstart of stale code is used.`);
  process.exit(0);
}

function refreshError(step, message) { return Object.assign(new Error(message), { step }); }

/** Runs a command with its output on stderr as it happens, and on failure says which line was the error. */
function run(command, argv, step) {
  return new Promise((done, fail) => {
    const child = spawn(command, argv, { cwd: root, stdio: ['inherit', 'pipe', 'pipe'], env: process.env });
    let printed = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { process.stderr.write(chunk); if (printed.length < 1 << 20) printed += chunk; });
    child.on('error', error => fail(refreshError(step, error.code === 'ENOENT' ? `${command} was not found on PATH` : error.message)));
    child.on('close', (status, signal) => {
      if (status === 0) return done();
      const cause = firstErrorLine(printed);
      fail(refreshError(step, `${[command, ...argv].join(' ')} ${signal ? `was stopped by ${signal}` : `exited with ${status}`}${cause ? `: ${cause}` : ''}`));
    });
  });
}

function build() {
  const { command, argv } = workspaceBuild(process.env, process.execPath);
  return run(command, argv, 'build');
}

/** Where a later run can learn why this one stopped. Written without the store lease, which is
 * only held once the daemon's own code is running; a failure here is advisory text. */
function rememberFailure(step, message) {
  try {
    const metadata = join(realpathSync(join(homedir(), '.lucidity')), 'installations', '.maintenance');
    if (!existsSync(metadata)) return;
    const file = join(metadata, 'development-last-failure.json');
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, `${JSON.stringify({ at: new Date().toISOString(), step, message: message.slice(0, 2000) }, null, 2)}\n`, { mode: 0o600 });
    renameSync(temporary, file);
  } catch { /* The error below is the record that matters. */ }
}

try {
  const packs = !args.some(arg => ['--activate', '--inventory', '--cleanup', '--archive'].includes(arg));
  // The refresh code runs from this checkout's build. Pack modes always rebuild; the rest reuse it unless it is missing.
  const built = existsSync(join(root, 'apps/daemon/dist/updates/developmentCli.js'));
  if (packs || !built) {
    try { await build(); } catch (error) { rememberFailure(error.step ?? 'build', error.message); throw error; }
  }
  const { runDevelopmentRefresh } = await import('../apps/daemon/dist/updates/developmentCli.js');
  await runDevelopmentRefresh(args, root, async () => run('npm', ['run', 'pack:npm'], 'pack'));
} catch (error) {
  console.error(`daemon:reload failed${error.step ? ` during ${error.step}` : ''}: ${error.message}`);
  if (process.env.DAEMON_RELOAD_DEBUG) console.error(error.stack);
  process.exitCode = 1;
}
