import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { requireNotarizationCredentials, windowsTesterProduct } from './installer-config.mjs';
import { requireHostedSigningHost } from '../../../scripts/desktop-release/hosted-signing-host.mjs';
import { approval, checkout, desktop, json, planPackaging, requireHost, requireMain,
  requireSpace, verifySetup, withPackagingLock } from './native-package-plan.mjs';

function commands({ builds, target, output, source }, team) {
  const tester = target === 'windows-tester';
  const steps = [];
  const node = (...args) => steps.push({ exe: process.execPath, args });
  const pnpm = (...args) => {
    // Windows Corepack is a .cmd shim. Only fixed arguments go through cmd.exe.
    if (tester) steps.push({ exe: 'cmd.exe', args: ['/d', '/s', '/c', 'corepack pnpm ' + args.join(' ')] });
    else steps.push({ exe: 'corepack', args: ['pnpm', ...args] });
  };
  pnpm('--filter', tester ? '"@lucidity/desktop^..."' : '@lucidity/desktop^...', '--workspace-concurrency=1', 'build');
  pnpm('check-types');
  pnpm('test');
  pnpm('test:installer');
  node('scripts/installer-security-check.mjs', path.join(output, 'security'));
  if (tester) pnpm('exec', 'electron', 'scripts/encryption-smoke.cjs');
  else steps.push({ exe: 'python3', args: ['../../.github/scripts/with-test-keychain.py', 'corepack', 'pnpm', 'exec', 'electron', 'scripts/encryption-smoke.cjs'] });
  for (const build of builds) {
    const { arch, installer, platform } = build;
    if (tester) pnpm('package:installer', 'win32', 'x64', '--windows-tester');
    else pnpm('package:installer', 'darwin', arch);
    steps.at(-1).build = build;
    let binary = path.join(installer, 'win-unpacked', `${windowsTesterProduct}.exe`);
    if (!tester) {
      const app = path.join(installer, arch === 'arm64' ? 'mac-arm64' : 'mac', 'Lucidity Build.app');
      binary = path.join(app, 'Contents/MacOS/Lucidity Build');
      const base = path.join(installer, `Lucidity-Code-${source.version}-darwin-${arch}`);
      steps.push(
        { exe: '/usr/bin/lipo', args: [binary, '-verify_arch', arch === 'arm64' ? 'arm64' : 'x86_64'] },
        { exe: '/usr/bin/codesign', args: ['--verify', '--deep', '--strict', '-R', `=anchor apple generic and certificate leaf[subject.OU] = "${team}"`, app] },
        { exe: '/usr/bin/xcrun', args: ['stapler', 'validate', app] },
        { exe: '/usr/sbin/spctl', args: ['--assess', '--type', 'execute', app] },
        { exe: '/usr/bin/hdiutil', args: ['verify', base + '.dmg'] },
        { exe: '/usr/bin/unzip', args: ['-tq', base + '.zip'] },
      );
    }
    node('scripts/smoke.mjs', binary, path.join(output, platform), ...(platform === 'darwin-x64' ? ['--rosetta-release'] : []));
  }
  node('scripts/release-assets.mjs', '--' + target, path.join(output, 'assets'), ...builds.map(build => build.installer));
  return steps;
}

function checkInstaller(build, source) {
  const receipt = json(path.join(build.installer, 'artifact.json'));
  const tester = build.platform === 'win32-x64';
  if (receipt.commit !== source.commit || receipt.tree !== source.tree || receipt.version !== source.version ||
      receipt.arch !== build.arch || receipt.platform !== (tester ? 'windows' : 'macos') ||
      receipt.channel !== (tester ? 'windows-tester' : undefined) || receipt.signing !== (tester ? 'test-only' : 'distribution') ||
      receipt.releaseId !== build.releaseId || receipt.daemonSetupSha256 !== build.manifestSha256)
    throw Error(`Unexpected installer identity for ${build.platform}.`);
  return receipt;
}

function run({ exe, args, build }) {
  const env = { ...process.env };
  if (!build || build.platform === 'win32-x64') {
    for (const key of Object.keys(env)) if (/^(APPLE_|CSC_|WIN_CSC_|LUCIDITY_DAEMON_SETUP_PAYLOAD)/i.test(key)) delete env[key];
  }
  if (build) env.LUCIDITY_DAEMON_SETUP_PAYLOAD = build.directory;
  execFileSync(exe, args, { cwd: desktop, stdio: 'inherit', env, windowsVerbatimArguments: exe === 'cmd.exe' });
}

function execute(plan, steps, ops) {
  const { source, output, builds, target } = plan;
  const tester = target === 'windows-tester';
  const platform = tester ? 'win32' : 'darwin';
  const assertCurrent = () => {
    if (!isDeepStrictEqual(ops.checkout(), source)) throw Error('Source changed during packaging.');
    ops.requireMain(source);
  };
  assertCurrent();
  const runId = ops.approval(source);
  const receipts = new Map();
  mkdirSync(path.dirname(output), { recursive: true });
  mkdirSync(output, { mode: 0o700 });
  const checkReceipts = () => {
    for (const build of builds) {
      verifySetup(build, source.daemon);
      if (!isDeepStrictEqual(receipts.get(build.platform), checkInstaller(build, source)))
        throw Error('Installer receipt changed after packaging.');
    }
  };
  for (const step of steps) {
    ops.requireSpace();
    if (step.build) {
      assertCurrent();
      verifySetup(step.build, source.daemon);
    }
    if (step.args[0] === 'scripts/release-assets.mjs') {
      assertCurrent();
      checkReceipts();
    }
    ops.run(step);
    if (step.build) receipts.set(step.build.platform, checkInstaller(step.build, source));
    if (step.args[0] === 'scripts/installer-security-check.mjs') {
      const security = json(path.join(step.args[1], 'receipt.json'));
      if (security.platform !== platform || security.passed !== true) throw Error('Native security checks failed.');
    }
    if (step.args[0] === 'scripts/smoke.mjs') {
      const smoke = json(path.join(step.args[2], 'result.json'));
      if (smoke.platform !== platform || smoke.binary !== step.args[1] || smoke.signInGate !== true || smoke.connection?.auth !== 'signed-out')
        throw Error('Missing signed-out smoke evidence for this binary.');
    }
  }
  ops.requireSpace();
  assertCurrent();
  checkReceipts();
  const manifest = json(path.join(output, 'assets', tester ? `tester-${source.version}.json` : 'downloads.json'));
  const ids = tester ? [manifest.releaseId] : manifest.downloads.map(item => item.releaseId);
  if (manifest.commit !== source.commit || manifest.tree !== source.tree || manifest.version !== source.version ||
      manifest.tag !== (tester ? 'windows-tester' : `desktop-v${source.version}`) ||
      (tester && (manifest.channel !== 'windows-tester' || manifest.prerelease !== true)) ||
      !isDeepStrictEqual(ids.sort(), builds.map(build => build.releaseId).sort()))
    throw Error('Assembled release differs from the approved installers.');
  const result = { target, runId, source, releaseIds: ids, assets: path.join(output, 'assets') };
  writeFileSync(path.join(output, 'checked.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  return result;
}

const local = { checkout, requireMain, approval, requireSpace, requireHost, requireHostedSigningHost, withPackagingLock, run, desktop, env: process.env };

export function nativePackage(args, ops = local) {
  const [file, flag, route] = args;
  const hosted = route === '--hosted';
  if (!file || file.startsWith('-') || args.length > 3 || (flag !== undefined && flag !== '--execute') ||
      (route !== undefined && (!hosted || flag !== '--execute')))
    throw Error('Usage: node apps/desktop/scripts/native-package.mjs CONFIG.json [--execute [--hosted]]');
  const config = json(file);
  const prepare = () => {
    const plan = planPackaging(config, ops.checkout(), ops.desktop);
    if (hosted) {
      if (plan.target !== 'mac-only') throw Error('Hosted signing only packages Mac distribution installers');
      ops.requireHostedSigningHost(plan.source);
    } else ops.requireHost(plan.target);
    ops.requireSpace();
    const team = ops.env.LUCIDITY_MAC_TEAM_ID ?? ops.env.APPLE_TEAM_ID;
    const steps = commands(plan, flag ? team : '<Apple team>');
    if (!flag) return { dryRun: true, ...plan, commands: steps.map(step => [step.exe, ...step.args]),
      deferred: ['GitHub main and desktop Prerelease approval', 'full setup verification', 'native checks, packaging and assembly'] };
    if (ops.env.LUCIDITY_DESKTOP_TEST_FEED) throw Error('Remove the desktop test feed override.');
    if (plan.target === 'mac-only') {
      requireNotarizationCredentials(ops.env);
      if (!/^[A-Z0-9]{10}$/.test(team ?? '')) throw Error('Set the Mac signing team.');
    }
    return execute(plan, steps, ops);
  };
  return flag ? ops.withPackagingLock(prepare) : prepare();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(nativePackage(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
