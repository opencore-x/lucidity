import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openClient, create, trash, raw, close } from '../src/client.mjs';
import { task } from '../src/fixtures.mjs';
test('Undo restores only its deletion batch and requires a restored parent', async () => {
  const root = mkdtempSync(join(tmpdir(), 'wm-trash-')); const client = openClient(root);
  try {
    await create(client, 'tasks', task('parent')); await create(client, 'tasks', task('child', undefined, { parent_id: 'parent' }));
    await trash(client, 'child', true); const childBatch = (await raw(client, 'tasks', 'child')).deletion_batch;
    await trash(client, 'parent', true); assert.notEqual((await raw(client, 'tasks', 'parent')).deletion_batch, childBatch);
    await assert.rejects(trash(client, 'child', false), /parent first/);
    await trash(client, 'parent', false); assert.equal((await raw(client, 'tasks', 'child')).deletion_batch, childBatch);
    await trash(client, 'child', false); assert.equal((await raw(client, 'tasks', 'child')).deleted_at, null);
  } finally { close(client); rmSync(root, { recursive: true, force: true }); }
});
