import { readFile } from 'node:fs/promises';
import { finalizeDaemonSetup } from './finalize-daemon-payload.js';

async function main() {
  const [config, output, ...extra] = process.argv.slice(2);
  if (!config || !output || extra.length) throw Error('Usage: finalize-daemon-setup.ts CONFIG.json OUTPUT_DIRECTORY');
  const { bundle, release } = JSON.parse(await readFile(config, 'utf8'));
  console.log(JSON.stringify(await finalizeDaemonSetup(bundle, release, output), null, 2));
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
