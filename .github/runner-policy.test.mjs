import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

test('Mac jobs use the dedicated self-hosted runner only while the repository is private', () => {
  for (const file of readdirSync(new URL('./workflows/', import.meta.url))) {
    if (!/\.ya?ml$/.test(file)) continue;
    const workflow = readFileSync(new URL(`./workflows/${file}`, import.meta.url), 'utf8');
    const configuration = workflow.split('\n').filter((line) => !line.trimStart().startsWith('#')).join('\n');
    // Cover direct runs-on, matrix values, expressions and manual runner choices.
    assert.doesNotMatch(configuration, /\b(?:macos-(?:latest|\d+)[\w.-]*|xcode-\d+[\w.-]*)\b/i, file);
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
