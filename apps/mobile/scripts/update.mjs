import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertRelease } from '../../../scripts/prerelease/verify.mjs';
import { ensureOtaCompatibility } from './ota-compatibility.mjs';

const mobile = fileURLToPath(new URL('../', import.meta.url));
const eas = JSON.parse(readFileSync(join(mobile, 'eas.json'), 'utf8'));

function profileEnvironment(name, platform) {
  const profile = eas.build[name];
  return {
    ...(profile.extends ? profileEnvironment(profile.extends, platform) : {}),
    ...profile.env,
    ...profile[platform]?.env,
  };
}

export function updatePlan(channel, platform, message) {
  if (!['beta', 'production'].includes(channel)) throw new Error('Channel must be beta or production.');
  if (!['ios', 'android', 'all'].includes(platform)) throw new Error('Platform must be ios, android or all.');
  if (!message?.trim()) throw new Error('Provide a release message.');

  return (platform === 'all' ? ['ios', 'android'] : [platform]).map((target) => {
    const profile = channel === 'production' ? 'production' : target === 'ios' ? 'testflight' : 'play-internal';
    return {
      platform: target,
      profile,
      env: profileEnvironment(profile, target),
      args: ['update', '--channel', channel, '--platform', target, '--environment', 'production',
        '--message', message, '--non-interactive'],
    };
  });
}

export function publishUpdates(plan, run = execFileSync, approve = assertRelease, compatible = ensureOtaCompatibility) {
  // Fail before publishing anything when tracked source differs from the release commit.
  run('git', ['diff', '--quiet', 'HEAD', '--'], { cwd: mobile, stdio: 'inherit' });
  approve('mobile');
  // Check every platform before publishing the first one. A stale receipt or
  // incompatible binary must not leave a partially published multi-platform OTA.
  compatible(plan);
  const require = createRequire(import.meta.url);
  const cli = join(dirname(require.resolve('eas-cli/package.json')), 'bin/run');
  for (const update of plan) {
    // iOS uses iCloud; Android uses local Notes. Export separately so both the
    // runtime version and embedded app configuration match each installed app.
    run(process.execPath, [cli, ...update.args], {
      cwd: mobile,
      env: { ...process.env, ...update.env },
      stdio: 'inherit',
    });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [channel, platform, message, option, ...extra] = process.argv.slice(2);
    if (extra.length || (option && option !== '--dry-run')) throw new Error('Unexpected arguments. Quote the release message.');
    const plan = updatePlan(channel, platform, message);
    if (option === '--dry-run') console.log(JSON.stringify(plan, null, 2));
    else publishUpdates(plan);
  } catch (error) {
    console.error(error.message);
    console.error('Usage: pnpm update:beta <ios|android|all> "Release message" [--dry-run]');
    process.exitCode = 1;
  }
}
