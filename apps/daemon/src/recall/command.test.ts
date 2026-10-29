import test from 'node:test';
import assert from 'node:assert/strict';
import { recallCommand, type RecallBackend } from './command.js';
import type { RecallDocument } from '@lucidity/shared';

test('old account links cannot read a newly paired source; paginated reads retain revisions', async () => {
  let reads = 0;
  const document: RecallDocument = { id: 'original', revision: 'revision', title: 'Message', text: 'x'.repeat(12005),
    authority: 'original', kind: 'message', location: {} };
  const service: RecallBackend = { binding: () => 'owner', search: () => ({ hits: [], coverage: [] }),
    read: async () => { reads++; return { status: 'available', document }; } };
  const query = { action: 'read', id: document.id, revision: document.revision, owner: 'other' };
  assert.equal((await recallCommand(service, query) as { status: string }).status, 'unavailable');
  assert.equal(reads, 0);
  const first = await recallCommand(service, { ...query, owner: 'owner' });
  assert.ok('document' in first);
  assert.equal(first.document.text.length, 12000);
  assert.equal(first.document.revision, 'revision');
  assert.equal(first.nextOffset, 12000);
  const last = await recallCommand(service, { ...query, owner: 'owner', offset: 12000 });
  assert.ok('document' in last);
  assert.equal(last.document.text, 'xxxxx');
  assert.equal(last.nextOffset, undefined);
});
