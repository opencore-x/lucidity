// Where daemon runtime archives are hosted from the release after Desktop 0.7.0.
// Versions already in the signed catalog keep the address they were published with.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ORIGIN = 'https://downloads.lucidity.build';
export const PLATFORMS = ['darwin-arm64', 'darwin-x64', 'win32-x64'];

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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [version, ...extra] = process.argv.slice(2);
  if (!version || extra.length) throw Error('Usage: node scripts/daemon-archives/plan.mjs VERSION');
  for (const platform of PLATFORMS) console.log(platform, archiveUrl(version, platform));
}
