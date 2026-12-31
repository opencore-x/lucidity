/** Build a disposable app and exercise the real native integrity enforcement. Never publishes. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { installerConfig } from './installer-config.mjs';
import { promises as fs } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { installWindows } from '../../../scripts/desktop-release/install-windows.mjs';
import { fileDigest } from '../../../scripts/desktop-release/runtime-artifacts.mjs';
const desktop = fileURLToPath(new URL('../', import.meta.url));
const outputArg = process.argv[2];
const testUpgrade = process.argv[3] === '--verify-windows-upgrade';
if (!outputArg || !['darwin', 'win32'].includes(process.platform))
  throw Error(
    'Usage on macOS/Windows: node scripts/installer-security-check.mjs NEW_OUTPUT_DIRECTORY',
  );
if (testUpgrade) assert(process.platform === 'win32' && process.arch === 'x64' &&
  process.env.RUNNER_ENVIRONMENT === 'github-hosted' && process.env.GITHUB_ACTIONS === 'true',
  'Use the Windows upgrade fixture on a disposable hosted runner');
const output = path.resolve(outputArg);
const require = createRequire(path.join(desktop, 'package.json'));
const { build, Platform, Arch } = require('electron-builder');
const builderRequire = createRequire(require.resolve('electron-builder'));
const { readAsar } = builderRequire('app-builder-lib/out/asar/asar.js');
const libRequire = createRequire(builderRequire.resolve('app-builder-lib'));
const { getCurrentFuseWire, FuseV1Options } = await import(
  pathToFileURL(libRequire.resolve('@electron/fuses')).href
);
// Refuse existing output: this test mutates only the disposable app it builds.
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.mkdir(output);
const stage = path.join(output, 'stage');
await fs.mkdir(stage);
await fs.mkdir(path.join(stage, 'dist-main'));
const fixtureManifest = {
  name: 'lucidity-security-fixture',
  version: '0.0.0',
  main: 'dist-main/main.cjs',
  description: 'Disposable native security acceptance',
  author: 'OpenCore',
};
await fs.writeFile(path.join(stage, 'package.json'), JSON.stringify(fixtureManifest));
await fs.writeFile(
  path.join(stage, 'dist-main/main.cjs'),
  `const { app } = require('electron');
const fs = require('fs');
const profile = process.env.LUCIDITY_FIXTURE_PROFILE;
if (profile) {
  fs.mkdirSync(profile, { recursive: true });
  app.setPath('userData', profile);
}
app.whenReady().then(() => {
  fs.writeFileSync(process.env.LUCIDITY_SECURITY_RESULT, 'valid payload');
  app.quit();
});`,
);
const packageOutput = path.join(output, 'package');
const newInstallerConfig = () => installerConfig({
  desktop,
  application: stage,
  output: packageOutput,
  electronVersion: require('electron/package.json').version,
  platform: process.platform,
  arch: process.arch,
  unsignedTest: true,
});
const config = newInstallerConfig();
const executable = testUpgrade ? 'Lucidity Security Fixture' : config.executableName;
const windowsTarget = testUpgrade ? 'nsis' : 'dir';
// electron-builder normalizes nested file lists in place on each build.
function fixtureConfig() {
  const fresh = newInstallerConfig();
  return {
    ...fresh,
    executableName: executable,
    productName: 'Lucidity Security Fixture',
    appId: 'my.lucidity.security-fixture',
    mac: { ...fresh.mac, target: ['dir'] },
    win: { ...fresh.win, target: [windowsTarget] },
    ...(testUpgrade ? { artifactName: 'Lucidity-Fixture-${version}.${ext}',
      nsis: { ...fresh.nsis, shortcutName: executable, uninstallDisplayName: executable, runAfterFinish: false } } : {}),
  };
}
await build({
  projectDir: desktop,
  config: fixtureConfig(),
  targets: (process.platform === 'darwin'
    ? Platform.MAC
    : Platform.WINDOWS
  ).createTarget([process.platform === 'win32' ? windowsTarget : 'dir'], process.arch === 'arm64' ? Arch.arm64 : Arch.x64),
  publish: 'never',
});
const bundle =
  process.platform === 'darwin'
    ? path.join(
        output,
        'package',
        process.arch === 'arm64' ? 'mac-arm64' : 'mac',
        `${config.mac.executableName}.app`,
      )
    : path.join(
        output,
        'package',
        process.arch === 'arm64' ? 'win-arm64-unpacked' : 'win-unpacked',
      );
const binary =
  process.platform === 'darwin'
    ? path.join(bundle, 'Contents/MacOS', config.mac.executableName)
    : path.join(bundle, `${executable}.exe`);
const resources = path.join(
  bundle,
  process.platform === 'darwin' ? 'Contents/Resources' : 'resources',
);
const fuses = await getCurrentFuseWire(
  process.platform === 'darwin' ? bundle : binary,
);
for (const [name, expected] of Object.entries({
  RunAsNode: 48,
  EnableNodeOptionsEnvironmentVariable: 48,
  EnableNodeCliInspectArguments: 48,
  EnableEmbeddedAsarIntegrityValidation: 49,
  OnlyLoadAppFromAsar: 49,
}))
  assert.equal(fuses[FuseV1Options[name]], expected, name);
const result = path.join(output, 'result.txt'),
  injection = path.join(output, 'injected.txt'),
  preload = path.join(output, 'inject.cjs');
await fs.writeFile(
  preload,
  `require('fs').writeFileSync(${JSON.stringify(injection)},'injected')`,
);
const exists = async (p) =>
  fs.access(p).then(
    () => true,
    () => false,
  );
async function launch(label, executablePath = binary, extraEnv = {}) {
  await fs.rm(result, { force: true });
  const child = spawn(executablePath, ['--inspect=0'], {
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      NODE_OPTIONS: `--require ${JSON.stringify(preload)}`,
      LUCIDITY_SECURITY_RESULT: result,
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', (d) => (log += d));
  child.stderr.on('data', (d) => (log += d));
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    child.kill();
  }, 15000);
  let outcome;
  try {
    outcome = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
  } finally {
    clearTimeout(timer);
  }
  await fs.writeFile(path.join(output, `${label}.log`), log);
  assert.equal(timedOut, false, `${label} timed out`);
  assert.equal(await exists(injection), false, 'NODE_OPTIONS injection');
  assert.equal(
    log.includes('Debugger listening'),
    false,
    'Node inspector enabled',
  );
  return { ...outcome, log };
}
const baseline = await launch('baseline');
assert.equal(baseline.code, 0, baseline.log);
assert.equal(await fs.readFile(result, 'utf8'), 'valid payload');
const asar = path.join(resources, 'app.asar');
const original = await fs.readFile(asar);
const outcomes = { baseline };
try {
  const archive = await readAsar(asar);
  const info = archive.getFile(path.join('dist-main', 'main.cjs'));
  const changed = Buffer.from(original);
  const offset = 8 + archive.headerSize + Number(info.offset);
  const marker = changed.indexOf('valid payload', offset);
  assert.ok(marker >= offset);
  changed.write('evil! payload', marker);
  await fs.writeFile(asar, changed);
  const tampered = await launch('tampered');
  outcomes.tampered = tampered;
  assert.equal(await exists(result), false, 'modified ASAR ran');
  assert.ok(tampered.code !== 0 || tampered.signal);
  assert.match(tampered.log, /ASAR Integrity Violation/);
  await fs.rename(asar, path.join(resources, 'saved.asar'));
  await fs.mkdir(path.join(resources, 'app'));
  await fs.writeFile(
    path.join(resources, 'app', 'package.json'),
    JSON.stringify({ main: 'index.js' }),
  );
  await fs.copyFile(
    path.join(stage, 'dist-main/main.cjs'),
    path.join(resources, 'app', 'index.js'),
  );
  const loose = await launch('loose-app');
  outcomes.loose = loose;
  assert.equal(await exists(result), false, 'loose app fallback ran');
  assert.ok(loose.code !== 0 || loose.signal);
} finally {
  await fs.writeFile(asar, original);
  await fs.rm(path.join(resources, 'saved.asar'), { force: true });
  await fs.rm(path.join(resources, 'app'), { force: true, recursive: true });
}
await fs.writeFile(
  path.join(output, 'receipt.json'),
  JSON.stringify(
    {
      platform: process.platform,
      arch: process.arch,
      fuses,
      outcomes,
      passed: true,
      checks: [
        'normal startup',
        'Node environment injection blocked',
        'Node inspector blocked',
        'modified ASAR rejected',
        'loose app fallback rejected',
      ],
    },
    null,
    2,
  ),
);
console.log(
  'PASS: native security fuses, startup, injection, ASAR tampering and loose-app rejection',
);

if (testUpgrade) {
  const scratch = await fs.mkdtemp(path.join(process.env.RUNNER_TEMP, 'windows-installer-fixture-'));
  try {
    const destination = path.join(scratch, 'installed');
    const profile = path.join(scratch, 'profile'), daemon = path.join(scratch, 'daemon');
    async function install(version) {
      const name = `Lucidity-Fixture-${version}.exe`;
      const artifact = path.join(packageOutput, name);
      const { size } = await fs.stat(artifact);
      const sha512 = await fileDigest(artifact, 'sha512', 'base64', size);
      if (version === fixtureManifest.version) {
        await assert.rejects(installWindows({ directory: packageOutput,
          installer: { name, size, sha512: Buffer.alloc(64).toString('base64') },
          destination, executable: `${executable}.exe` }), /checksum differs/);
        await assert.rejects(fs.access(destination), { code: 'ENOENT' });
      }
      const installed = await installWindows({ directory: packageOutput, installer: { name, size, sha512 },
        destination, executable: `${executable}.exe` });
      const installedAsar = path.join(destination, 'resources', 'app.asar');
      const bundleSize = (await fs.stat(asar)).size;
      const checksum = await fileDigest(asar, 'sha256', 'hex', bundleSize);
      assert.equal(await fileDigest(installedAsar, 'sha256', 'hex', bundleSize), checksum);
      assert.equal((await launch(`installed-${version}`, installed, { LUCIDITY_FIXTURE_PROFILE: profile })).code, 0);
      assert.equal(await fs.readFile(result, 'utf8'), 'valid payload');
      return checksum;
    }
    const previous = await install(fixtureManifest.version);
    await fs.mkdir(daemon);
    await fs.mkdir(profile, { recursive: true });
    const markers = [path.join(profile, 'fixture-draft'), path.join(daemon, 'fixture-data')];
    for (const marker of markers) await fs.writeFile(marker, 'disposable upgrade marker', { flag: 'wx' });
    const version = '0.0.1';
    await fs.writeFile(path.join(stage, 'package.json'), JSON.stringify({ ...fixtureManifest, version }));
    await build({ projectDir: desktop, config: fixtureConfig(),
      targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64), publish: 'never' });
    assert.notEqual(await install(version), previous, 'Expected the new app bytes after upgrading in place');
    for (const marker of markers) assert.equal(await fs.readFile(marker, 'utf8'), 'disposable upgrade marker');
    console.log('PASS: verified NSIS fixture installed, launched and upgraded in place with isolated fixture files retained');
  } finally { await fs.rm(scratch, { force: true, recursive: true }); }
}
