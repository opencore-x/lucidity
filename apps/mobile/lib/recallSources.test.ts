import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRecallLink, readRecallSource, sourceDisplayText, recallMarkdown } from './recallSources';
import type { RecallDocument } from '@lucidity/shared';

const link = { id: 'original', revision: 'a'.repeat(64), owner: 'b'.repeat(64), computer: '01900000-0000-7000-8000-000000000099' };
test('citations remain in the installed app variant without rewriting external links', () => {
  const url = `lucidity://recall/source?${new URLSearchParams(link)}`;
  assert.equal(recallMarkdown(`[Source](${url})`, 'lucidity-dev'), `[Source](${url.replace('lucidity:', 'lucidity-dev:')})`);
  assert.equal(recallMarkdown(url, 'lucidity'), url);
  assert.equal(recallMarkdown('https://example.com and lucidity://recall/source?bad', 'lucidity-dev'), 'https://example.com and lucidity://recall/source?bad');
});
test('source links validate identity, revision and original pairing', () => {
  assert.deepEqual(parseRecallLink(link), link);
  for (const bad of [{ ...link, computer: '' }, { ...link, owner: '' }, { ...link, id: ['original'] }, {}])
    assert.equal(parseRecallLink(bad), undefined);
});
test('source reads preserve revision and pagination and discard responses after an account switch', async () => {
  let scope = true;
  const unavailable = { status: 'unavailable' as const, message: 'Deleted.' };
  assert.deepEqual(await readRecallSource(link, 12000, () => scope, async command => {
    assert.deepEqual(command, { action: 'read', id: link.id, revision: link.revision, owner: link.owner, offset: 12000 });
    return unavailable;
  }), unavailable);
  await assert.rejects(readRecallSource(link, 0, () => scope, async () => { scope = false; return unavailable; }), /changed/);
  await assert.rejects(readRecallSource(link, 0, () => scope, async () => assert.fail('Must not send')), /Reconnect/);
});
test('live records show current fields while original messages remain verbatim', () => {
  const doc: RecallDocument = { ...link, title: 'Task', kind: 'task', authority: 'live', location: {},
    text: JSON.stringify({ title: 'Ship recall', status: 'completed', description: 'Checked on both providers.' }) };
  assert.equal(sourceDisplayText(doc), 'Ship recall\n\nStatus: Completed\n\nChecked on both providers.');
  assert.equal(sourceDisplayText({ ...doc, kind: 'message', text: 'Original **words**' }), 'Original **words**');
});
