import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { credentials, run } from './flow.mjs';
import { page } from './page.mjs';

const env = process.env;
const mode = process.argv[2];
const cleanup = [];
let stage = 'host and inputs';
try {
  const architecture = env.REHEARSAL_ARCH;
  assert(process.platform === 'darwin' && env.RUNNER_OS === 'macOS' && env.RUNNER_ENVIRONMENT === 'github-hosted');
  assert((architecture === 'arm64' && env.RUNNER_ARCH === 'ARM64') || (architecture === 'x64' && env.RUNNER_ARCH === 'X64'));
  assert.equal(process.arch, architecture);
  assert(env.GITHUB_REPOSITORY === 'opencore-x/lucidity' &&
    env.GITHUB_WORKFLOW_REF === 'opencore-x/lucidity/.github/workflows/desktop-mac-rehearsal.yml@' + env.GITHUB_REF);
  if (mode === 'pair') {
    assert(env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_REF === 'refs/heads/dev' &&
      env.GITHUB_SHA === env.REVIEWED_SHA && env.GITHUB_SHA === env.GITHUB_WORKFLOW_SHA &&
      env.GITHUB_RUN_ATTEMPT === '1' && env.GITHUB_JOB === 'pair');
  } else assert(mode === 'launch' && env.GITHUB_EVENT_NAME === 'pull_request' && !env.CLERK_TICKET);
  const identity = mode === 'pair' ? credentials(env) : undefined;
  delete env.CLERK_TICKET;
  const bundle = join(env.RUNNER_TEMP, 'baseline/Lucidity Build.app/Contents');
  const manifest = JSON.parse(await readFile(join(bundle, 'Resources/daemon-setup/manifest.json'), 'utf8'));
  assert(manifest.platform === `darwin-${architecture}` && manifest.bootstrap.release.version === '0.19.0');
  const root = await mkdtemp(join(env.RUNNER_TEMP, 'profiles-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  stage = 'Desktop launch';
  const app = await page(join(bundle, 'MacOS/Lucidity Build'), [], join(root, 'app'),
    'lucidity-code://app/index.html', cleanup);
  stage = 'Chrome launch';
  const chrome = join(root, 'chrome');
  const browser = await page('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ['--headless=new', '--no-first-run', '--no-default-browser-check', '--user-data-dir=' + chrome, 'about:blank'],
    chrome, 'about:blank', cleanup);
  await run(app, browser, identity, name => { stage = name; console.log(name); });
} catch {
  console.error('Rehearsal failed during ' + stage + ' or account cleanup.');
  process.exitCode = 1;
} finally {
  for (const close of cleanup.reverse()) {
    try { await close(); } catch { console.error('Profile cleanup failed.'); process.exitCode = 1; }
  }
}
if (!process.exitCode) console.log(mode === 'pair'
  ? '0.7.0 paired, connected and disconnected. Rehearsal only.'
  : '0.7.0 and the browser launched signed out. No pairing attempted.');
