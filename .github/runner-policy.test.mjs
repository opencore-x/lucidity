import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const hostedMacLabel = /\b(?:macos-(?:latest|\d+)[\w.-]*|xcode-\d+[\w.-]*)\b/gi;

test('Mac jobs use the standard hosted runner for the public repository', () => {
  for (const file of readdirSync(new URL('./workflows/', import.meta.url))) {
    if (!/\.ya?ml$/.test(file)) continue;
    const workflow = readFileSync(new URL(`./workflows/${file}`, import.meta.url), 'utf8');
    const configuration = workflow.split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n');
    assert.doesNotMatch(configuration, /\b(?:self-hosted|mac-mini)\b/i, file);
    const jobs = configuration.split('\njobs:\n')[1] ?? '';
    for (const job of jobs.split(/\n(?= {2}[\w-]+:\s*\n)/)) {
      const labels = job.match(hostedMacLabel) ?? [];
      if (!labels.length) continue;
      assert.ok(labels.every(label => label === 'macos-15' || label === 'macos-26' ||
        (['desktop-mac-rehearsal.yml', 'desktop-native-acceptance.yml'].includes(file) && label === 'macos-26-intel')),
        `${file}: use the approved standard macOS runner for this workflow`);
      assert.match(job, /^ {4}if:.*\bgithub\.event\.repository\.private == false\b/m,
        `${file}: hosted Mac jobs must require a public repository`);
    }
  }
});

test('native prerelease checks use no release secrets and keep fork PRs outside the gate', () => {
  const gate = readFileSync(new URL('./workflows/prerelease.yml', import.meta.url), 'utf8');
  assert.match(gate, /github\.event\.pull_request\.head\.repo\.full_name != github\.repository\n\s+run: \|\n[^\n]+\n\s+exit 1\n[^\n]+\n\s+- uses: actions\/checkout@[a-f0-9]{40}\b/);
  for (const file of ['desktop-package.yml', 'mobile-sync-pilot.yml', 'watch-capture.yml']) {
    const workflow = readFileSync(new URL(`./workflows/${file}`, import.meta.url), 'utf8');
    assert.match(workflow, /^ {4}if:.*github\.event\.pull_request\.head\.repo\.full_name == github\.repository/m, file);
    assert.doesNotMatch(workflow, /\b(?:secrets\s*:|secrets\.|environment\s*:|id-token\s*:)/, file);
  }
});

test('public PR checks use read-only hosted runners without release credentials', () => {
  const workflow = readFileSync(new URL('./workflows/public-checks.yml', import.meta.url), 'utf8');
  assert.match(workflow, /^on:\n  pull_request:\n    branches: \[dev\]\n    types: \[[^\n]+\]\n\n/m);
  assert.match(workflow, /^permissions:\n  contents: read\n\n/m);
  assert.doesNotMatch(workflow, /\b(?:secrets\s*:|secrets\.|environment\s*:|self-hosted\b|pull_request_target\b)/);
  const jobs = workflow.split('\njobs:\n')[1].split(/\n(?= {2}[\w-]+:\s*\n)/);
  for (const job of jobs) {
    assert.match(job, /^ {4}if: github\.event\.repository\.private == false$/m);
    assert.doesNotMatch(job, /^ {4}permissions:/m);
  }
  assert.match(workflow, /uses: \.\/\.github\/workflows\/ci\.yml/);
  assert.match(workflow, /^ {8}os: \[macos-15, windows-latest\]$/m);
  assert.match(workflow, /^ {10}persist-credentials: false$/m);
});

test('Desktop runtime publication isolates upload credentials and dispatches the catalog verifier from approved main', () => {
  const workflow = readFileSync(new URL('./workflows/publish-desktop-runtime.yml', import.meta.url), 'utf8');
  assert.match(workflow, /^on:\n  workflow_dispatch:\n    inputs:/m);
  assert.match(workflow, /^permissions: \{\}$/m);
  assert.match(workflow, /cancel-in-progress: false/);
  const [publish, dispatch] = workflow.split('\njobs:\n')[1].split('\n  dispatch-verification:\n');
  const mainGuard = /^    if: github\.repository == 'opencore-x\/lucidity' && github\.event\.repository\.private == false && github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main' && github\.sha == inputs\.main_sha$/m;
  for (const job of [publish, dispatch]) {
    assert.match(job, mainGuard);
    assert.match(job, /^    runs-on: ubuntu-latest$/m);
  }
  assert.match(publish, /^    environment: desktop-runtime-publication\n    permissions:\n      contents: read\n      actions: read$/m);
  const [stage, upload] = publish.split('      - name: Publish immutable archives to the existing R2 bucket\n');
  assert.match(stage, /ref: \$\{\{ github\.sha \}\}\n          fetch-depth: 2\n          persist-credentials: false/);
  assert.match(stage, /stage-hosted\.mjs[\s\S]*git\/ref\/heads\/main/);
  assert.doesNotMatch(stage, /secrets\./);
  assert.match(upload, /R2_BUCKET: lucidity-downloads/);
  assert.deepEqual([...upload.matchAll(/secrets\.(\w+)/g)].map(([, name]) => name), ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']);
  assert.match(upload, /publish\.mjs "\$RELEASE_DIRECTORY" --publish/);
  assert.match(dispatch, /^    needs: publish$/m);
  assert.match(dispatch, /^    permissions:\n      actions: write$/m);
  assert.doesNotMatch(dispatch, /secrets\.|environment:|actions\/checkout/);
  assert.match(dispatch, /gh workflow run verify-daemon-archives\.yml --repo "\$GITHUB_REPOSITORY" --ref dev --json/);
});
