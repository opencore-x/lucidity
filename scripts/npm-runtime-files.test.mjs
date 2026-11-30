import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { assertRuntimePackagePaths, copyRuntimePackage, runtimeManifest, tarListingPaths } from './npm-runtime-files.mjs';

test('copies runtime assets and upstream notices without original source, tests or maps', t => {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-runtime-files-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'source'), output = join(root, 'output');
  const files = {
    LICENSE: 'commercial', 'src/index.ts': 'private implementation',
    'src/executor/codexProtocol/LICENSE': 'Apache upstream notice',
    'src/thinking-orb/ATTRIBUTION.md': 'MIT upstream notice',
    'dist/index.js': 'export const value = 42;\n//# sourceMappingURL=data:application/json;base64,c2VjcmV0',
    'dist/index.js.map': 'private sourcesContent', 'dist/index.d.ts': 'private types',
    'dist/deleted.test.js': 'stale test', 'dist/workflowCrash.integration.js': 'integration fixture',
    'dist/__fixtures__/fixture.json': 'test data', 'dist/persona/lucid.md': 'runtime persona',
    'dist/assets/speech/lucidity-speech': 'binary',
    'dist/assets/speech/licenses/FluidAudio/LICENSE': 'upstream speech notice',
  };
  for (const [file, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(source, file)), { recursive: true });
    writeFileSync(join(source, file), contents);
  }
  copyRuntimePackage(source, output);
  assert.equal(readFileSync(join(output, 'dist/index.js'), 'utf8'), 'export const value = 42;');
  for (const file of ['src', 'dist/index.js.map', 'dist/index.d.ts', 'dist/deleted.test.js', 'dist/workflowCrash.integration.js', 'dist/__fixtures__'])
    assert.equal(existsSync(join(output, file)), false, file);
  for (const [file, contents] of Object.entries({
    LICENSE: 'commercial', 'dist/executor/codexProtocol/LICENSE': 'Apache upstream notice',
    'dist/thinking-orb/ATTRIBUTION.md': 'MIT upstream notice',
    'dist/persona/lucid.md': 'runtime persona', 'dist/assets/speech/lucidity-speech': 'binary',
    'dist/assets/speech/licenses/FluidAudio/LICENSE': 'upstream speech notice',
  })) assert.equal(readFileSync(join(output, file), 'utf8'), contents);
});

test('rejects Lucidity source/maps even in stale dist while preserving third-party source', () => {
  for (const path of ['src/index.ts', 'native/speech/Speech.swift', 'dist/index.js.map', 'dist/src/leak.js', 'vendor/runtime/src/prompt.ts', 'vendor/notes/dist/index.d.ts'])
    assert.throws(() => assertRuntimePackagePaths([path]), /Lucidity source/);
  assertRuntimePackagePaths(['dist/index.js', 'vendor/runtime/dist/index.js', 'vendor/mcp-server/vendor/zod/src/index.ts', 'node_modules/example/src/index.ts']);
});

test('checks Windows tar listings without rejecting vendored Zod tests or allowing private source', () => {
  const archivePaths = entries => tarListingPaths(entries.join('\r\n') + '\r\n')
    .map(path => path.replace(/^package\//, ''));
  const paths = ['package/vendor/mcp-server/vendor/zod/src/v3/tests/all-errors.test.ts', 'package/dist/index.js'];
  assert.doesNotThrow(() => assertRuntimePackagePaths(archivePaths(paths)));
  assert.throws(() => assertRuntimePackagePaths(archivePaths([...paths, 'package/dist/src/private.ts'])), /Lucidity source/);
});

test('removes declaration entrypoints while preserving runtime exports', () => {
  const original = { main: './dist/index.js', types: './dist/index.d.ts', exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } } };
  assert.deepEqual(runtimeManifest(original), { main: './dist/index.js', exports: { '.': { default: './dist/index.js' } } });
  assert.equal(original.types, './dist/index.d.ts');
});
