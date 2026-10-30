import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const mobile = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve('eas-cli/package.json')), 'bin/run');

export function requireCompatibleBuild(builds, fingerprint, update) {
  const build = builds.find((candidate) => candidate.status === 'FINISHED' &&
    candidate.platform === update.platform.toUpperCase() &&
    candidate.buildProfile === update.profile && candidate.distribution === 'STORE' &&
    !candidate.isForIosSimulator && candidate.fingerprint?.hash === fingerprint && candidate.runtime?.version);
  if (!build) throw new Error(`No finished ${update.platform} ${update.profile} store build matches the current native fingerprint. Build and distribute a compatible binary before OTA.`);
  return build;
}

export function ensureOtaCompatibility(plan, run = execFileSync) {
  for (const update of plan) {
    const call = (args) => JSON.parse(run(process.execPath, [cli, ...args], {
      cwd: mobile, env: { ...process.env, ...update.env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
    }));
    const fingerprint = call(['fingerprint:generate', '--platform', update.platform,
      '--build-profile', update.profile, '--json', '--non-interactive']);
    if (!/^[a-f0-9]{40,64}$/.test(fingerprint.hash)) throw new Error('EAS returned no usable native fingerprint.');
    const builds = call(['build:list', '--platform', update.platform, '--build-profile', update.profile,
      '--status', 'finished', '--distribution', 'store', '--fingerprint-hash', fingerprint.hash,
      '--limit', '10', '--json', '--non-interactive']);
    if (!Array.isArray(builds)) throw new Error('EAS returned an unexpected build list.');
    const build = requireCompatibleBuild(builds, fingerprint.hash, update);
    console.log(`Native compatibility: ${update.platform}, build ${build.id}, runtime ${build.runtime.version}.`);
  }
}
