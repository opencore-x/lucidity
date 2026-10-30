import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertRelease } from '../../../scripts/prerelease/verify.mjs';

const mobile = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(import.meta.url);
const cli = join(dirname(require.resolve('eas-cli/package.json')), 'bin/run');
const activeStatuses = ['NEW', 'IN_PROGRESS', 'WAITING', 'ACTION_REQUIRED'];

export function submitBeta(platform, run = execFileSync, approve = assertRelease) {
  if (!['all', 'android', 'ios'].includes(platform)) throw new Error('Choose all, android or ios.');
  approve('mobile');
  const call = (args) => JSON.parse(run(process.execPath, [cli, ...args], {
    cwd: mobile, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
  }));
  for (const status of activeStatuses) {
    const runs = call(['workflow:runs', '--workflow', 'beta-release.yml', '--status', status, '--limit', '1', '--json']);
    if (!Array.isArray(runs)) throw new Error('EAS returned an unexpected run list.');
    if (runs.length) throw new Error(`Beta workflow ${runs[0].id} is ${status}. Finish or cancel it before another release.`);
  }
  // Upload the checked-out source, avoiding a dependency on Expo's GitHub App.
  const result = call(['workflow:run', '.eas/workflows/beta-release.yml', '--non-interactive', '--no-wait',
    '--input', `platform=${platform}`, '--json']);
  if (typeof result.id !== 'string' || typeof result.url !== 'string' || !result.url.startsWith('https://expo.dev/')) {
    throw new Error('EAS accepted the request but returned no usable run link. Inspect EAS before retrying.');
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = submitBeta(process.argv[2]);
    const summary = `Submitted beta workflow to EAS: ${result.url}\n\nThis confirms submission only. Check the linked verification, build and store-submission jobs before calling the release delivered.\n`;
    console.log(summary);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `eas_run_id=${result.id}\neas_run_url=${result.url}\n`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
