import { readFile } from 'node:fs/promises';
import { packDaemonRuntime } from '../dist/updates/packRuntime.js';

try {
  const [configPath, destination, ...extra] = process.argv.slice(2);
  if (!configPath || !destination || extra.length)
    throw Error('Usage: node apps/daemon/scripts/pack-runtime.mjs CONFIG.json ABSOLUTE_OUTPUT.tgz');
  const { bundle, release, archiveUrl } = JSON.parse(await readFile(configPath, 'utf8'));
  console.log(JSON.stringify(await packDaemonRuntime(bundle, release, archiveUrl, destination), null, 2));
} catch (error) { console.error(error); process.exitCode = 1; }
