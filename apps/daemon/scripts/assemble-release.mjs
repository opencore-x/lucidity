import { readFile } from 'node:fs/promises';
import { assembleDaemonRelease } from '../dist/updates/assembleRelease.js';

try {
  const [config, output, ...extra] = process.argv.slice(2);
  if (!config || !output || extra.length)
    throw Error('Usage: node apps/daemon/scripts/assemble-release.mjs CONFIG.json OUTPUT_DIRECTORY');
  console.log(JSON.stringify(await assembleDaemonRelease(JSON.parse(await readFile(config, 'utf8')), output), null, 2));
} catch (error) { console.error(error); process.exitCode = 1; }
