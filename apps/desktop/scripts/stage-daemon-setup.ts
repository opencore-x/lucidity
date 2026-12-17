/** Pack the finalized installer input after any nested code signing has completed. */
import { mkdir, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { create } from 'tar';
import { HOSTED_API_URL } from '@lucidity/shared';
import { DesktopDaemonSetup } from '../src/daemonSetup.js';
import { setupArchiveName } from '../src/daemonSetupArchive.js';
import { verifyMacDaemonSignatures } from './mac-daemon-signing.js';

async function main() {
  const [source, destination, platform, flag, value, extra] = process.argv.slice(2);
  if (!source || !destination || !platform || extra) throw Error('Expected payload, destination and target platform.');
  const verifier = (payload: string) => new DesktopDaemonSetup({ payload, retained: '', managed: '',
    apiUrl: HOSTED_API_URL, target: platform, view: () => ({ auth: 'signed-out', connected: false, presence: null }) });
  if (flag === '--verify-only') {
    const [manifestSha256, archiveSha256, unexpected] = (value ?? '').split(':');
    if (unexpected !== undefined || ![manifestSha256, archiveSha256].every(hash => /^[a-f0-9]{64}$/.test(hash ?? '')))
      throw Error('Expected the original manifest and archive digests.');
    const resources = (await readdir(source)).sort();
    if (resources.length !== 2 || resources[0] !== 'manifest.json' || resources[1] !== setupArchiveName)
      throw Error('Unexpected packed setup resources.');
    // Verify the resource bytes and their full inventory again after the installer signs the app.
    await verifier(source).verifyPayload('archive', { manifestSha256, archiveSha256 });
    return;
  }
  if (flag && (flag !== '--mac-team' || !value) || !flag && value) throw Error('Unexpected setup packaging arguments.');
  const { manifest, id, raw, root } = await verifier(source).verifyPayload();
  const files = Object.keys(manifest.files).sort();
  if (value) await verifyMacDaemonSignatures(root, files, value);
  const resolved = path.resolve(destination);
  const output = path.join(await realpath(path.dirname(resolved)), path.basename(resolved));
  const relative = path.relative(root, output);
  if (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
    throw Error('Packed output must be outside the verified setup tree.');
  await mkdir(output, { mode: 0o700 });
  try {
    await create({ cwd: root, file: path.join(output, setupArchiveName), gzip: true,
      portable: true, mtime: new Date(0), strict: true }, files);
    await writeFile(path.join(output, 'manifest.json'), raw, { flag: 'wx' });
    const verified = await verifier(output).verifyPayload('archive');
    if (verified.id !== id || !('archiveSha256' in verified)) throw Error('Packed setup inventory changed.');
    console.log(JSON.stringify({ manifestSha256: id, archiveSha256: verified.archiveSha256,
      archiveBytes: verified.archiveBytes, unpackedBytes: verified.unpackedBytes, files: files.length }));
  } catch (error) {
    await rm(output, { recursive: true, force: true });
    throw error;
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
