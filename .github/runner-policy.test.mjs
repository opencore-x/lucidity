import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const hostedMacLabel = /\b(?:macos-(?:latest|\d+)[\w.-]*|xcode-\d+[\w.-]*)\b/i;

test('Mac jobs use the private dedicated runner outside the public PR workflow', () => {
  for (const file of readdirSync(new URL('./workflows/', import.meta.url))) {
    if (!/\.ya?ml$/.test(file)) continue;
    const workflow = readFileSync(new URL(`./workflows/${file}`, import.meta.url), 'utf8');
    const configuration = workflow.split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n');
    // Cover direct runs-on, matrix values, expressions and manual runner choices.
    if (file !== 'public-checks.yml') assert.doesNotMatch(configuration, hostedMacLabel, file);
    for (const line of configuration.split('\n').filter((line) => /^\s+runs-on:/.test(line))) {
      if (/macOS|mac-mini|self-hosted/.test(line)) {
        for (const label of ['self-hosted', 'macOS', 'ARM64', 'lucidity-mac-mini']) {
          assert.ok(line.includes(label), `${file}: local Mac routing must require ${label}`);
        }
      }
    }
    // Job conditions evaluate before GitHub assigns the runner.
    const jobs = configuration.split('\njobs:\n')[1] ?? '';
    for (const job of jobs.split(/\n(?= {2}[\w-]+:\s*\n)/)) {
      if (/^ {4}runs-on:.*\bself-hosted\b/m.test(job)) {
        assert.match(job, /^ {4}if:.*\bgithub\.event\.repository\.private == true\b/m,
          `${file}: self-hosted jobs must require a private repository`);
      }
    }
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
