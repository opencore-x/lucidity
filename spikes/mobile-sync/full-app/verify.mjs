import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const platform = process.argv[2];
assert(['ios', 'android'].includes(platform));
assert.equal(process.env.CI, 'true');
const repository = resolve(import.meta.dirname, '../../..');
const evidence = join(repository, '.context/full-sync', platform);
const mobile = join(repository, 'apps/mobile');
const require = createRequire(join(mobile, 'package.json'));
const run = (bin, args) => execFileSync(bin, args, { encoding: 'utf8' }).trim();
const configuration = JSON.parse(
  readFileSync(join(evidence, 'configuration.json'), 'utf8'),
);
let config;
let artifact;
let signing;
if (platform === 'ios') {
  const product = join(
    evidence,
    'derived/Build/Products/Release-iphonesimulator/Lucidity.app',
  );
  assert(
    existsSync(join(product, 'main.jsbundle')),
    'Missing embedded Hermes bundle',
  );
  assert(statSync(join(product, 'main.jsbundle')).size > 100_000);
  const info = JSON.parse(
    run('plutil', ['-convert', 'json', '-o', '-', join(product, 'Info.plist')]),
  );
  const expo = JSON.parse(
    run('plutil', ['-convert', 'json', '-o', '-', join(product, 'Expo.plist')]),
  );
  assert.equal(info.CFBundleIdentifier, 'com.lucidity.app.dev');
  assert.equal(expo.EXUpdatesRuntimeVersion, configuration.runtimeVersion);
  config = JSON.parse(
    readFileSync(join(product, 'EXConstants.bundle/app.config'), 'utf8'),
  );
  const pods = readFileSync(join(mobile, 'ios/Podfile.lock'), 'utf8');
  assert(
    pods.includes('op-sqlite') && pods.includes('powersync-react-native'),
    'Native sync pods missing from the build',
  );
  artifact = join(evidence, 'LucidityDev-local-sync-simulator.tar.gz');
  run('tar', ['-czf', artifact, '-C', join(product, '..'), 'Lucidity.app']);
  signing = 'Unsigned arm64 iOS Simulator build';
} else {
  const apk = join(
    mobile,
    'android/app/build/outputs/apk/release/app-release.apk',
  );
  const entries = run('unzip', ['-Z1', apk]).split('\n');
  assert(
    entries.includes('assets/index.android.bundle'),
    'Missing embedded Hermes bundle',
  );
  assert(
    entries.includes('lib/x86_64/libop-sqlite.so'),
    'Native OP-SQLite missing from the APK',
  );
  assert(
    entries.some((entry) => /lib\/x86_64\/.*powersync.*\.so$/.test(entry)),
    'Native PowerSync missing from the APK',
  );
  config = JSON.parse(run('unzip', ['-p', apk, 'assets/app.config']));
  const sdk = process.env.ANDROID_SDK_ROOT || process.env.ANDROID_HOME;
  assert(sdk, 'Android SDK path missing');
  const version = readdirSync(join(sdk, 'build-tools')).sort((a, b) =>
    b.localeCompare(a, undefined, { numeric: true }),
  )[0];
  const badging = run(join(sdk, 'build-tools', version, 'aapt2'), [
    'dump',
    'badging',
    apk,
  ]);
  assert(badging.includes("package: name='com.lucidity.app.dev'"));
  const certificate = run(join(sdk, 'build-tools', version, 'apksigner'), [
    'verify',
    '--print-certs',
    apk,
  ]);
  assert(
    certificate.includes('CN=Android Debug'),
    'This acceptance APK unexpectedly uses a release signing identity',
  );
  artifact = join(evidence, 'LucidityDev-local-sync-x86_64.apk');
  copyFileSync(apk, artifact);
  signing = 'Disposable Android debug keystore, embedded release bundle';
}
assert.equal(config.extra.taskSyncEnabled, true);
assert.equal(config.extra.APP_ENV, 'development');
assert.equal(config.extra.apiUrl, 'http://localhost:58081');
assert.equal(
  config[platform].bundleIdentifier ?? config[platform].package,
  'com.lucidity.app.dev',
);
function packageVersion(name) {
  let directory = dirname(require.resolve(name));
  while (directory !== dirname(directory)) {
    const manifest = join(directory, 'package.json');
    if (existsSync(manifest)) {
      const pkg = JSON.parse(readFileSync(manifest, 'utf8'));
      if (pkg.name === name) return pkg.version;
    }
    directory = dirname(directory);
  }
  throw new Error('Cannot find the installed manifest for ' + name);
}
const packages = Object.fromEntries(
  [
    '@powersync/react-native',
    '@op-engineering/op-sqlite',
    'react-native',
    '@clerk/clerk-expo',
  ].map((name) => [name, packageVersion(name)]),
);
writeFileSync(
  join(evidence, 'build.json'),
  JSON.stringify(
    {
      ...configuration,
      status: 'compiled-and-inspected',
      artifact,
      bytes: statSync(artifact).size,
      signing,
      packages,
    },
    null,
    2,
  ),
);
console.log(`FULL_APP_BUILD_VERIFIED ${platform}`);
