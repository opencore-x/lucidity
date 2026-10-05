import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

assert.equal(process.env.CI, 'true');
assert.equal(process.platform, 'darwin');
const evidence = resolve(
  import.meta.dirname,
  '../../../.context/full-sync/ios',
);
mkdirSync(evidence, { recursive: true });
const run = (bin, args) => execFileSync(bin, args, { encoding: 'utf8' }).trim();
const sdk = run('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path']);
const target = 'arm64-apple-ios17.0-simulator';
const source = join(evidence, 'compiler-probe.c');
const object = join(evidence, 'compiler-probe.o');
try {
  writeFileSync(source, 'int local_sync_compiler_probe(void) { return 1; }\n');
  run('xcrun', [
    '--sdk',
    'iphonesimulator',
    'clang',
    '-target',
    target,
    '-isysroot',
    sdk,
    '-c',
    source,
    '-o',
    object,
  ]);
  assert.equal(run('lipo', ['-archs', object]), 'arm64');
  writeFileSync(
    join(evidence, 'toolchain.json'),
    JSON.stringify(
      {
        hostArchitecture: process.arch,
        compilerTarget: target,
        xcode: run('xcodebuild', ['-version']),
        simulatorSdk: run('xcrun', [
          '--sdk',
          'iphonesimulator',
          '--show-sdk-version',
        ]),
        arm64ObjectVerified: true,
      },
      null,
      2,
    ),
  );
} finally {
  rmSync(source, { force: true });
  rmSync(object, { force: true });
}
console.log('Verified Xcode can compile for the arm64 iOS Simulator.');
