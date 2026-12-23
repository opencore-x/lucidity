import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { checkArchive, checkSource } from './check-npm-release.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'npm-release-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, text) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const manifest = {
    name: '@opencorelabs/lucidity',
    version: '1.2.3',
    license: 'SEE LICENSE IN LICENSE',
    repository: { url: 'git+https://github.com/opencore-x/lucidity.git' },
  };
  write('npm/package.json', JSON.stringify(manifest));
  write('apps/daemon/package.json', JSON.stringify({ name: '@lucidity/daemon', private: true, version: manifest.version }));
  write('package/package.json', JSON.stringify(manifest));
  write('package/vendor/mcp-server/package.json', JSON.stringify({ name: '@lucidity/mcp-server', version: manifest.version }));
  for (const path of [
    'dist/assets/speech/lucidity-speech',
    'LICENSE',
    'vendor/runtime/dist/executor/codexProtocol/LICENSE',
    'vendor/shared/dist/thinking-orb/ATTRIBUTION.md',
    'dist/assets/speech/licenses/FluidAudio/LICENSE',
  ])
    write(`package/${path}`, 'fixture');
  write('npm/LICENSE', 'fixture');
  const archive = join(root, 'dist/npm/opencorelabs-lucidity-1.2.3.tgz');
  function pack() {
    mkdirSync(dirname(archive), { recursive: true });
    execFileSync('tar', ['-czf', archive, '-C', root, 'package']);
    write(
      'dist/npm/pack-report.json',
      JSON.stringify({
        filename: 'opencorelabs-lucidity-1.2.3.tgz',
        integrity: `sha512-${createHash('sha512').update(readFileSync(archive)).digest('base64')}`,
      }),
    );
  }
  pack();
  return { root, manifest, archive, write, pack };
}

test('accepts a matching stable release archive with speech support', (t) => {
  const { root, archive } = fixture(t);
  assert.equal(checkArchive('1.2.3', root), archive);
});

test('rejects preparing a release when the checkout daemon version has drifted', (t) => {
  const { root, write } = fixture(t);
  write('apps/daemon/package.json', JSON.stringify({ name: '@lucidity/daemon', private: true, version: '1.2.2' }));
  assert.throws(() => checkSource('1.2.3', root), /apps\/daemon\/package\.json must match/);
  assert.throws(() => checkArchive('1.2.3', root), /apps\/daemon\/package\.json must match/);
});

test('rejects an archive with a stale bundled MCP version', (t) => {
  const { root, write, pack } = fixture(t);
  write('package/vendor/mcp-server/package.json', JSON.stringify({ name: '@lucidity/mcp-server', version: '1.2.2' }));
  pack();
  assert.throws(() => checkArchive('1.2.3', root), /Bundled MCP version differs/);
});

test('rejects omitted, prerelease, malformed and mismatched versions', (t) => {
  const { root } = fixture(t);
  for (const version of [
    undefined,
    '',
    '1.2.3-beta.1',
    '01.2.3',
    '../1.2.3',
    '1.2.4',
  ]) {
    assert.throws(() => checkSource(version, root));
  }
});

test('rejects a valid tarball belonging to another package or release', (t) => {
  const { root, manifest, write, pack } = fixture(t);
  for (const change of [
    { name: '@someone/else' },
    { version: '1.2.2' },
    { license: 'AGPL-3.0-only' },
    { repository: { url: 'https://github.com/another/repo' } },
  ]) {
    write('package/package.json', JSON.stringify({ ...manifest, ...change }));
    pack();
    assert.throws(() => checkArchive('1.2.3', root), /differs from source/);
  }
});

test('rejects a changed archive even when its manifest is still readable', (t) => {
  const { root, archive } = fixture(t);
  writeFileSync(archive, Buffer.from('extra bytes'), { flag: 'a' });
  assert.throws(() => checkArchive('1.2.3', root), /changed after packing/);
});

test('refuses to publish the Linux check archive without the speech helper', (t) => {
  const { root, pack } = fixture(t);
  rmSync(join(root, 'package/dist/assets/speech/lucidity-speech'));
  pack();
  assert.throws(
    () => checkArchive('1.2.3', root),
    /missing dist\/assets\/speech\/lucidity-speech/,
  );
});


test('refuses source-bearing archives and mismatched license text', t => {
  const { root, write, pack } = fixture(t);
  write('package/vendor/runtime/src/prompts.ts', 'private');
  pack();
  assert.throws(() => checkArchive('1.2.3', root), /Lucidity source/);
  rmSync(join(root, 'package/vendor/runtime/src'), { recursive: true });
  write('package/LICENSE', 'old license');
  pack();
  assert.throws(() => checkArchive('1.2.3', root), /license differs/);
});
