import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

test('workflows never select a GitHub-hosted Mac, including matrix and input defaults', () => {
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
  }
});
