import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const configOnly = process.argv[2]?.startsWith('config-');
const platform = process.argv[2]?.replace(/^config-/, '');
assert(['ios', 'android', 'android-local-api'].includes(platform));
assert.equal(process.env.CI, 'true', 'Only run in the disposable CI checkout');
assert.equal(process.env.APP_ENV, 'development');
assert.equal(process.env.EXPO_PUBLIC_TASK_SYNC_ENABLED, '1');
assert.equal(process.env.EXPO_PUBLIC_API_URL, 'http://localhost:58081');
const repository = resolve(import.meta.dirname, '../../..');
const mobile = join(repository, 'apps/mobile');
const require = createRequire(join(mobile, 'package.json'));
const evidence = join(
  repository,
  '.context/full-sync',
  platform === 'ios' ? 'ios' : 'android',
);
mkdirSync(evidence, { recursive: true });
const run = (command, args, options = {}) =>
  execFileSync(command, args, { cwd: mobile, stdio: 'inherit', ...options });

if (platform === 'android-local-api') {
  const manifestFile = join(mobile, 'android/app/src/main/AndroidManifest.xml');
  const { AndroidConfig } = require('@expo/config-plugins');
  const manifest =
    await AndroidConfig.Manifest.readAndroidManifestAsync(manifestFile);
  const application =
    AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  assert(application, 'Generated Android application is missing');
  application.$['android:usesCleartextTraffic'] = 'true';
  await AndroidConfig.Manifest.writeAndroidManifestAsync(
    manifestFile,
    manifest,
  );
  console.log(
    'Enabled the local HTTP fixture for the CI development APK only.',
  );
  process.exit(0);
}

// Skia's podspec checks both Apple directories, even for an iOS-only target.
// Its generic postinstall also copies tvOS and Android into every native job.
if (!configOnly) {
  const skia = dirname(
    require.resolve('@shopify/react-native-skia/package.json'),
  );
  const fromSkia = createRequire(join(skia, 'package.json'));
  for (const target of platform === 'ios' ? ['ios', 'macos'] : ['android']) {
    const binaryPackage =
      target === 'android'
        ? 'react-native-skia-android'
        : `react-native-skia-apple-${target}`;
    const binaries = dirname(fromSkia.resolve(binaryPackage + '/package.json'));
    const destination = join(skia, 'libs', target);
    mkdirSync(destination, { recursive: true });
    cpSync(join(binaries, 'libs'), destination, { recursive: true });
    assert(
      existsSync(
        join(
          destination,
          target === 'android' ? 'x86_64' : 'libskia.xcframework',
        ),
      ),
    );
  }

  if (platform === 'ios') {
    run(process.execPath, ['scripts/prepare-eas-ios-audio.mjs'], {
      env: { ...process.env, EAS_BUILD_PLATFORM: 'ios' },
    });
  }
}

const raw = run(
  'pnpm',
  ['exec', 'expo', 'config', '--type', 'public', '--json'],
  { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' },
);
const config = JSON.parse(raw);
assert.equal(config.ios.bundleIdentifier, 'com.lucidity.app.dev');
assert.equal(config.android.package, 'com.lucidity.app.dev');
assert.equal(config.extra.taskSyncEnabled, true);
assert.equal(config.extra.apiUrl, 'http://localhost:58081');
assert.equal(config.extra.APP_ENV, 'development');
assert.equal(config.extra.notesStorage, 'local');
assert(
  /powersync/.test(
    platform === 'ios' ? config.ios.runtimeVersion : config.runtimeVersion,
  ),
);
assert(
  /^pk_(live|test)_/.test(config.extra.clerkPublishableKey),
  'Missing public Clerk client configuration',
);
assert(existsSync(require.resolve('@powersync/react-native/package.json')));
const clerkHost = Buffer.from(
  config.extra.clerkPublishableKey.replace(/^pk_(live|test)_/, ''),
  'base64',
).toString();
const receipt = {
  sourceRevision: process.env.GITHUB_SHA,
  platform,
  appId: 'com.lucidity.app.dev',
  apiUrl: config.extra.apiUrl,
  taskSyncEnabled: true,
  runtimeVersion:
    platform === 'ios' ? config.ios.runtimeVersion : config.runtimeVersion,
  requestedArchitectures:
    platform === 'ios'
      ? ['arm64']
      : (process.env.LUCIDITY_ANDROID_ABIS || 'arm64-v8a,x86_64')
          .split(',')
          .sort(),
  authConfiguration: clerkHost.includes('.invalid')
    ? 'compile-only placeholder'
    : 'configured public Clerk key; session acceptance still required',
  scope:
    'Full application compilation only. No store submission or signed-in UI acceptance.',
};
writeFileSync(
  join(evidence, 'configuration.json'),
  JSON.stringify(receipt, null, 2),
);
if (clerkHost.includes('.invalid'))
  console.warn(
    'Compile-only artifact: set MOBILE_SYNC_CLERK_PUBLISHABLE_KEY for real sign-in acceptance.',
  );
console.log('Verified local-first development build configuration.');
