import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { DaemonReleaseSchema } from '@lucidity/shared';
import { DaemonSetupManifestSchema, DesktopDaemonSetup } from '../src/daemonSetup.js';

/** Bind a verified payload to the completed platform matrix without changing executable bytes. */
export async function finalizeDaemonSetup(bundle: { directory: string; manifestSha256: string }, input: unknown, destination: string) {
  const release = DaemonReleaseSchema.parse(input);
  if (!release.runtimeArchives) throw Error('Final release requires all platform archives');
  const source = await realpath(bundle.directory);
  const raw = await readFile(path.join(source, 'manifest.json'));
  if (raw.length > 4 * 1024 * 1024 || createHash('sha256').update(raw).digest('hex') !== bundle.manifestSha256)
    throw Error('Payload manifest differs from the reviewed bundle');
  const manifest = DaemonSetupManifestSchema.parse(JSON.parse(raw.toString()));
  const { runtimeArchives: _archives, ...original } = release;
  if (!isDeepStrictEqual(original, manifest.bootstrap.release))
    throw Error('Final release may only add platform archives to the original declaration');
  const receiptPath = 'lucidity/.lucidity-release.json';
  if (!manifest.files[receiptPath] || !isDeepStrictEqual(JSON.parse(await readFile(path.join(source, receiptPath), 'utf8')), original))
    throw Error('Payload release receipt differs');
  const verifier = (payload: string) => new DesktopDaemonSetup({ payload, retained: '', managed: '',
    target: manifest.platform, apiUrl: manifest.apiUrl, view: () => ({ auth: 'signed-out', connected: false, presence: null }) });
  await verifier(source).verifyPayload();
  const output = path.join(await realpath(path.dirname(path.resolve(destination))), path.basename(destination));
  const relative = path.relative(source, output);
  if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`)))
    throw Error('Final payload must be outside the original bundle');
  await mkdir(output, { mode: 0o700 });
  try {
    for (const file of Object.keys(manifest.files)) {
      const target = path.join(output, file);
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(path.join(source, file), target);
    }
    // Check copies before replacing the only file allowed to change.
    await writeFile(path.join(output, 'manifest.json'), raw, { flag: 'wx' });
    await verifier(output).verifyPayload();
    const receipt = `${JSON.stringify(release)}\n`;
    await writeFile(path.join(output, receiptPath), receipt);
    manifest.files[receiptPath] = createHash('sha256').update(receipt).digest('hex');
    manifest.bootstrap.release = release;
    await writeFile(path.join(output, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    const verified = await verifier(output).verifyPayload();
    return { directory: output, manifestSha256: verified.id, platform: manifest.platform };
  } catch (error) { await rm(output, { recursive: true, force: true }); throw error; }
}
