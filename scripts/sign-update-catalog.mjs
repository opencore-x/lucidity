import { readFile, writeFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { signReleaseCatalog } from '../apps/daemon/dist/updates/signCatalog.js';
import { requireVerifiedArchives } from './daemon-archives/gate.mjs';

const [catalogPath, keysPath, keyId, privatePath, artifactsPath, outputPath, previousPath, ...extra] = process.argv.slice(2);
if (!outputPath || extra.length) throw new Error('Usage: npm run sign:updates -- CATALOG KEYS KEY_ID PRIVATE_KEY ARTIFACT_PATHS OUTPUT [PREVIOUS_ENVELOPE]');
const read = async (path) => {
  if ((await stat(path)).size > 128 * 1024) throw new Error('Release metadata exceeds size limit');
  return readFile(path, 'utf8');
};
try {
  const catalog = JSON.parse(await read(catalogPath));
  const previous = previousPath ? await read(previousPath) : undefined;
  const output = await signReleaseCatalog(catalog, {
    keys: JSON.parse(await read(keysPath)), keyId, privateKey: await read(privatePath),
    artifacts: JSON.parse(await read(artifactsPath)), previous,
  });
  // After signing, which has verified the previous catalog's signature.
  await requireVerifiedArchives(catalog, previous);
  await writeFile(resolve(outputPath), `${output}\n`, { mode: 0o600, flag: 'wx' });
  console.log(`Signed catalog saved to ${resolve(outputPath)}. Nothing uploaded or published.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Catalog signing failed'); process.exitCode = 1;
}
