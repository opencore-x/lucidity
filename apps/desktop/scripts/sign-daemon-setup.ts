import { readFile } from 'node:fs/promises';
import { signMacDaemonSetup } from './mac-daemon-signing.js';

async function main() {
  const [config, output, ...extra] = process.argv.slice(2);
  if (!config || !output || extra.length) throw Error('Usage: sign-daemon-setup.ts CONFIG.json OUTPUT_DIRECTORY');
  console.log(JSON.stringify(await signMacDaemonSetup(JSON.parse(await readFile(config, 'utf8')), output), null, 2));
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
