/** Optional release payload; paths and keys never come from renderer IPC. */
import { mkdir, copyFile, chmod, stat } from 'node:fs/promises';
import path from 'node:path';
import { DesktopDaemonSetup } from '../src/daemonSetup.js';
import { verifyMacDaemonSignatures } from './mac-daemon-signing.js';
import { HOSTED_API_URL } from '@lucidity/shared';
async function main() {
  const [source, destination, platform] = process.argv.slice(2);
  if (!source || !destination || !platform) throw Error('Expected payload, destination and target platform.');
  const setup = new DesktopDaemonSetup({ payload: path.resolve(source), retained: '', managed: '',
    apiUrl: HOSTED_API_URL, target: platform,
    view: () => ({ auth: 'signed-out', connected: false, presence: null }) });
  const { manifest, node, id } = await setup.verifyPayload();
  const team = process.argv[6];
  if (team) await verifyMacDaemonSignatures(path.resolve(source), Object.keys(manifest.files), team);
  if (process.argv[5] === '--verify-only') {
    console.log(`Verified managed setup payload ${id}`);
    process.exit(0);
  }
  await mkdir(destination, { recursive: true });
  // Copy only reviewed inventory entries; unrelated files never enter the installer.
  for (const relative of ['manifest.json', ...Object.keys(manifest.files)]) {
    const input = path.join(source, relative), output = path.join(destination, relative);
    await mkdir(path.dirname(output), { recursive: true });
    await copyFile(input, output);
    await chmod(output, relative === node || ((await stat(input)).mode & 0o111) ? 0o755 : 0o644);
  }
  await new DesktopDaemonSetup({ payload: destination, retained: '', managed: '', apiUrl: manifest.apiUrl, target: platform,
    view: () => ({ auth: 'signed-out', connected: false, presence: null }) }).verifyPayload();
  console.log(`Verified managed setup payload ${id}`);
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
