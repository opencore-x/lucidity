import { readFile } from 'node:fs/promises';
import { prepareDaemonSetup } from './daemon-setup-payload.js';

async function main() {
  const [config, output, ...extra] = process.argv.slice(2);
  if (!config || !output || extra.length) throw Error('Usage: prepare-daemon-setup.ts CONFIG.json OUTPUT_DIRECTORY');
  const result = await prepareDaemonSetup(JSON.parse(await readFile(config, 'utf8')), output);
  console.log(JSON.stringify(result, null, 2));
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
