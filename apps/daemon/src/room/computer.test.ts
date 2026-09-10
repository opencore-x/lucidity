import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computerId } from './computer.js';

test('installation identity survives repeated reads and separate installs differ', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-computer-'));
  try {
    const path = join(dir, 'one', 'computer-id');
    const id = computerId(path);
    assert.equal(computerId(path), id);
    assert.equal(readFileSync(path, 'utf8'), id);
    assert.notEqual(computerId(join(dir, 'two', 'computer-id')), id);
    assert.equal(statSync(path).mode & 0o777, 0o600);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
