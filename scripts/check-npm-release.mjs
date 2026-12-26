import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertRuntimePackagePaths, tarListingPaths } from './npm-runtime-files.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const packageName = '@opencorelabs/lucidity';
const repository = 'git+https://github.com/opencore-x/lucidity.git';
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

export function checkDaemonWorkspaceVersion(version, directory = root) {
  const daemon = readJson(join(directory, 'apps/daemon/package.json'));
  assert.equal(daemon.version, version, 'apps/daemon/package.json must match the version in npm/package.json.');
  return daemon;
}

export function checkSource(version, directory = root) {
  assert.match(
    version,
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/,
    'Supply the exact stable release version.',
  );
  const source = readJson(join(directory, 'npm/package.json'));
  assert.equal(source.name, packageName, 'Unexpected npm package.');
  assert.equal(
    source.version,
    version,
    'Requested version does not match npm/package.json.',
  );
  assert.equal(
    source.repository?.url,
    repository,
    'Unexpected source repository.',
  );
  assert.equal(source.license, 'SEE LICENSE IN LICENSE', 'Expected commercial package license.');
  checkDaemonWorkspaceVersion(source.version, directory);
  return source;
}

export function checkArchive(version, directory = root) {
  const source = checkSource(version, directory);
  const output = join(directory, 'dist/npm');
  const filename = `opencorelabs-lucidity-${version}.tgz`;
  const report = readJson(join(output, 'pack-report.json'));
  assert.equal(
    report.filename,
    filename,
    'Pack report points to another archive.',
  );
  const archive = join(output, filename);
  const integrity = `sha512-${createHash('sha512').update(readFileSync(archive)).digest('base64')}`;
  assert.equal(report.integrity, integrity, 'Archive changed after packing.');
  const manifest = JSON.parse(
    execFileSync('tar', ['-xOf', archive, 'package/package.json'], {
      encoding: 'utf8',
    }),
  );
  for (const field of ['name', 'version', 'license']) {
    assert.equal(
      manifest[field],
      source[field],
      `Archive ${field} differs from source.`,
    );
  }
  assert.equal(
    manifest.repository?.url,
    repository,
    'Archive repository differs from source.',
  );
  const files = new Set(tarListingPaths(execFileSync('tar', ['-tzf', archive], { encoding: 'utf8' })));
  for (const path of [
    'dist/assets/speech/lucidity-speech',
    'LICENSE',
    'vendor/mcp-server/package.json',
    'vendor/runtime/dist/executor/codexProtocol/LICENSE',
    'vendor/shared/dist/thinking-orb/ATTRIBUTION.md',
    'dist/assets/speech/licenses/FluidAudio/LICENSE',
  ]) {
    assert.ok(
      files.has(`package/${path}`),
      `Release archive is missing ${path}.`,
    );
  }
  assertRuntimePackagePaths([...files].map(path => path.replace(/^package\//, '')));
  const mcpManifest = JSON.parse(execFileSync('tar', ['-xOf', archive, 'package/vendor/mcp-server/package.json'], { encoding: 'utf8' }));
  assert.equal(mcpManifest.version, version, 'Bundled MCP version differs from the npm release.');
  assert.equal(execFileSync('tar', ['-xOf', archive, 'package/LICENSE'], { encoding: 'utf8' }),
    readFileSync(join(directory, 'npm/LICENSE'), 'utf8'), 'Archive license differs from source.');
  return archive;
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const [mode, version, ...extra] = process.argv.slice(2);
    assert.ok(
      ['--source', '--archive'].includes(mode) && !extra.length,
      'Usage: node scripts/check-npm-release.mjs --source|--archive VERSION',
    );
    if (mode === '--source') checkSource(version);
    else console.log(checkArchive(version));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
