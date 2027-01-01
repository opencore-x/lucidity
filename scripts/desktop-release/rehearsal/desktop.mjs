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
  const target = `${process.platform}-${process.arch}`;
  assert(['darwin-arm64', 'darwin-x64', 'win32-x64'].includes(target));
  assert.equal(env.REHEARSAL_TARGET, target);
  const windows = process.platform === 'win32';
  assert(env.RUNNER_ENVIRONMENT === 'github-hosted' && env.RUNNER_OS === (windows ? 'Windows' : 'macOS'));
  assert.equal(env.RUNNER_ARCH, process.arch === 'arm64' ? 'ARM64' : 'X64');
  assert(env.GITHUB_REPOSITORY === 'opencore-x/lucidity' &&
    env.GITHUB_WORKFLOW_REF === 'opencore-x/lucidity/.github/workflows/desktop-mac-rehearsal.yml@' + env.GITHUB_REF);
  if (mode === 'pair') {
    assert(env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_REF === 'refs/heads/dev' &&
      env.GITHUB_SHA === env.REVIEWED_SHA && env.GITHUB_SHA === env.GITHUB_WORKFLOW_SHA &&
      env.GITHUB_RUN_ATTEMPT === '1' && env.GITHUB_JOB === 'pair');
  } else assert(mode === 'launch' && env.GITHUB_EVENT_NAME === 'pull_request' && !env.CLERK_TICKET);
  const identity = mode === 'pair' ? credentials(env) : undefined;
  delete env.CLERK_TICKET;
  const bundle = join(env.RUNNER_TEMP, 'baseline', windows ? 'app' : 'Lucidity Build.app/Contents');
  const resources = join(bundle, windows ? 'resources' : 'Resources');
  const manifest = JSON.parse(await readFile(join(resources, 'daemon-setup/manifest.json'), 'utf8'));
  assert(manifest.platform === target && manifest.bootstrap.release.version === '0.19.0');
  const root = await mkdtemp(join(env.RUNNER_TEMP, 'profiles-'));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  stage = 'Desktop launch';
  const app = await page(join(bundle, windows ? 'Lucidity Build (Tester).exe' : 'MacOS/Lucidity Build'), [], join(root, 'app'),
    'lucidity-code://app/index.html', cleanup);
  stage = 'Chrome launch';
  const chrome = join(root, 'chrome');
  const chromeBinary = windows ? join(env.ProgramFiles, 'Google/Chrome/Application/chrome.exe')
    : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const browser = await page(chromeBinary,
    ['--headless=new', '--no-first-run', '--no-default-browser-check', '--user-data-dir=' + chrome, 'about:blank'],
    chrome, 'about:blank', cleanup);
  await run(app, browser, identity, name => { stage = name; console.log(name); }, {
    report: (phase, status) => console.log(`${phase}: ${status}`),
  });
} catch {
  console.error('Rehearsal failed during ' + stage + '.');
  process.exitCode = 1;
} finally {
  for (const close of cleanup.reverse()) {
    try { await close(); } catch { console.error('Profile cleanup failed.'); process.exitCode = 1; }
  }
}
if (!process.exitCode) console.log(mode === 'pair'
  ? '0.7.0 paired, connected and disconnected. Rehearsal only.'
  : '0.7.0 and the browser launched signed out. No pairing attempted.');
