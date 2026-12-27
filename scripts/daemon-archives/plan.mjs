// Where daemon runtime archives are hosted from the release after Desktop 0.7.0.
// Versions already in the signed catalog keep the address they were published with.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ORIGIN = 'https://downloads.lucidity.build';
export const PLATFORMS = ['darwin-arm64', 'darwin-x64', 'win32-x64'];
/** Newest agent versions that stay hosted, counted over every version in the catalog. */
export const KEEP = 4;
export const MAX_BUCKET_BYTES = 8e9;
export const size = bytes => `${(bytes / 1e9).toFixed(2)} GB`;
export const total = objects => objects.reduce((sum, object) => sum + object.bytes, 0);

const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const PLATFORM = /^(darwin|win32|linux)-(arm64|x64)$/;

export function archiveKey(version, platform) {
  if (!VERSION.test(version) || !PLATFORM.test(platform)) throw Error(`Not a release archive: ${version} ${platform}`);
  return `computer-releases/${version}/lucidity-${version}-${platform}.tgz`;
}

export const archiveUrl = (version, platform) => `${ORIGIN}/${archiveKey(version, platform)}`;

export function parseKey(key) {
  const match = /^computer-releases\/([^/]+)\/lucidity-\1-([^/]+)\.tgz$/.exec(key);
  return match && VERSION.test(match[1]) && PLATFORM.test(match[2]) ? { version: match[1], platform: match[2] } : null;
}

const byVersion = (a, b) => {
  const [x, y] = [a, b].map(version => version.split('.').map(Number));
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};
export const keptVersions = daemons => daemons.map(daemon => daemon.artifact.version).sort(byVersion).slice(-KEEP);
const hostedHere = daemon => Object.values(daemon.artifact.runtimeArchives ?? {})
  .some(artifact => artifact.archiveUrl.startsWith(`${ORIGIN}/`));

/** Desktop entries to retire before an agent hosted here can be deleted. */
export function planRetirement(catalog) {
  const kept = new Set(keptVersions(catalog.daemons));
  const going = new Set(catalog.daemons.filter(daemon => !kept.has(daemon.artifact.version) && hostedHere(daemon))
    .map(daemon => daemon.artifact.version));
  return catalog.clients.filter(client => client.supported && ['macos', 'windows'].includes(client.platform)
    && going.has(client.recommendedDaemon));
}

/** Only an archive of an older listed version that no supported entry recommends may go. */
export function planCleanup(catalog, objects) {
  const kept = keptVersions(catalog.daemons);
  const listed = new Set(catalog.daemons.map(daemon => daemon.artifact.version));
  const remove = [], blocked = [], unknown = [];
  for (const object of objects) {
    const archive = parseKey(object.key);
    if (!archive || !listed.has(archive.version)) { unknown.push(object); continue; }
    if (kept.includes(archive.version)) continue;
    const clients = catalog.clients.filter(client => client.supported && client.recommendedDaemon === archive.version);
    if (clients.length) blocked.push({ ...object, clients: clients.map(client => client.id) });
    else remove.push(object);
  }
  return { kept, remove, blocked, unknown };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [version, ...extra] = process.argv.slice(2);
  if (!version || extra.length) throw Error('Usage: node scripts/daemon-archives/plan.mjs VERSION');
  for (const platform of PLATFORMS) console.log(platform, archiveUrl(version, platform));
}
