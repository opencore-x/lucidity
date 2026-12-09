import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';

const tabs = fileURLToPath(new URL('../app/(tabs)/', import.meta.url));

// Tapping a tab that has not been opened yet shows the first screen its stack declares.
// `unstable_settings.initialRouteName` does not reach the navigator, so Code opened on the
// worktree archive.
test('each tab stack declares its initial screen before any other', () => {
  const checked: string[] = [];
  for (const group of readdirSync(tabs)) {
    const path = `${tabs}${group}/_layout.tsx`;
    if (!existsSync(path)) continue;
    const source = readFileSync(path, 'utf8');
    const initial = source.match(/initialRouteName: '([^']+)'/)?.[1];
    const first = source.match(/<Stack\.Screen\s+name="([^"]+)"/)?.[1];
    if (!initial || !first) continue;
    assert.equal(first, initial, group);
    checked.push(group);
  }
  assert.ok(checked.includes('(code)'));
});
