import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { discoverProfiles } from './discover.js';

test('finds signed-in profile folders that are not linked yet', () => {
  const home = mkdtempSync(join(tmpdir(), 'discover-'));
  try {
    for (const name of ['.claude', '.claude-work', '.claude-empty', '.codex-side']) mkdirSync(join(home, name));
    writeFileSync(join(home, '.claude', 'settings.json'), '{}');
    writeFileSync(join(home, '.claude-work', '.claude.json'), '{}');
    writeFileSync(join(home, '.claude.json'), '{}');
    writeFileSync(join(home, '.codex-side', 'auth.json'), '{}');
    assert.deepEqual(discoverProfiles('claude', [join(home, '.claude')], home).map(p => p.name), ['.claude-work']);
    assert.deepEqual(discoverProfiles('claude', [join(home, '.claude'), join(home, '.claude-work')], home), []);
    assert.deepEqual(discoverProfiles('codex', [], home).map(p => p.name), ['.codex-side']);
  } finally { rmSync(home, { recursive: true, force: true }); }
});
