import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { PRERELEASE_WORKFLOWS } from './prerelease-policy.mjs';

const hostedMacLabel = /\b(?:macos-(?:latest|\d+)[\w.-]*|xcode-\d+[\w.-]*)\b/gi;
const detachedWorkflows = new Set(['code-keyboard.yml', 'mobile-sync-app.yml', 'npm-package.yml']);
const nativePrerelease = ['desktop-package.yml', 'mobile-sync-pilot.yml', 'watch-capture.yml'];

test('candidate and hosted release jobs use standard hosted Mac runners', () => {
  for (const file of readdirSync(new URL('./workflows/', import.meta.url))) {
    if (!/\.ya?ml$/.test(file)) continue;
    const workflow = readFileSync(new URL(`./workflows/${file}`, import.meta.url), 'utf8');
    const configuration = workflow.split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n');
    if (detachedWorkflows.has(file)) {
      // These existing dispatch/tag workflows are outside this promotion and their runners stay detached.
      assert.ok(!Object.hasOwn(PRERELEASE_WORKFLOWS, file), file);
      assert.doesNotMatch(configuration, /^ {2}(?:pull_request(?:_target)?|workflow_call):/m, file);
    } else {
      assert.doesNotMatch(configuration, /\b(?:self-hosted|mac-mini)\b/i, file);
    }
    const jobs = configuration.split('\njobs:\n')[1] ?? '';
    for (const job of jobs.split(/\n(?= {2}[\w-]+:\s*\n)/)) {
      const labels = job.match(hostedMacLabel) ?? [];
      if (!labels.length) continue;
      assert.ok(labels.every(label => label === 'macos-15' || label === 'macos-26'), file);
      assert.match(job, /^ {4}if:.*\bgithub\.event\.repository\.private == false\b/m, file);
    }
  }
});

test('native prerelease checks use no release credentials and keep fork PRs outside the gate', () => {
  const gate = readFileSync(new URL('./workflows/prerelease.yml', import.meta.url), 'utf8');
  assert.match(gate, /github\.event\.pull_request\.head\.repo\.full_name != github\.repository\n\s+run: \|\n[^\n]+\n\s+exit 1\n[^\n]+\n\s+- uses: actions\/checkout@v4/);
  for (const file of nativePrerelease) {
    const workflow = readFileSync(new URL(`./workflows/${file}`, import.meta.url), 'utf8');
    assert.match(workflow, /^ {4}if:.*github\.event\.pull_request\.head\.repo\.full_name == github\.repository/m, file);
    assert.doesNotMatch(workflow, /\b(?:secrets\s*:|secrets\.|environment\s*:|id-token\s*:)/, file);
  }
});
