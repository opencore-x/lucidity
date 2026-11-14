#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log(`Usage: pnpm daemon:reload [--prepare-only] [--archive FILE]
       pnpm daemon:reload --activate
       pnpm daemon:reload --inventory | --cleanup
Optional: --protect SLOT (repeatable), --reference-file FILE (repeatable),
          --adopt-rollback-receipt FILE (completed legacy activation receipt).
Refresh builds and packs this checkout, prepares an isolated content-addressed
installation, drains work, verifies activation, retains rollback, then cleans.
Legacy daemons without the drain API are prepared only; stop the service after
finishing work once, then run --activate. No kickstart of stale code is used.`);
  process.exit(0);
}
function run(argv) {
  const result = spawnSync('npm', argv, { cwd: root, stdio: ['inherit', 2, 2], env: process.env });
  if (result.status !== 0) throw new Error(`npm ${argv.join(' ')} failed`);
}
run(['run', 'build', '--prefix', 'apps/daemon']);
const { runDevelopmentRefresh } = await import('../apps/daemon/dist/updates/developmentCli.js');
await runDevelopmentRefresh(args, root, async () => run(['run', 'pack:npm']));
