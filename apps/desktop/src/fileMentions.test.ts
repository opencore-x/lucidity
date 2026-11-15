import test from 'node:test';
import assert from 'node:assert/strict';
import { fileMentionQuery, fileMentionText, matchingFiles } from '../renderer/fileMentionSearch';

test('file mentions match only the token at a collapsed caret boundary', () => {
  assert.deepEqual(fileMentionQuery('Read @license', 13), { query: 'license', start: 5, end: 13 });
  assert.deepEqual(fileMentionQuery('@src/app.ts and more', 11), { query: 'src/app.ts', start: 0, end: 11 });
  assert.deepEqual(fileMentionQuery('Look (@', 7), { query: '', start: 6, end: 7 });
  for (const text of ['me@example.com', 'Read @license please', '@"path with spaces"', '@@license', 'plain text'])
    assert.equal(fileMentionQuery(text, text.length), null, text);
});
test('file suggestions rank exact filenames before partial names and directory matches', () => {
  const paths = ['license-notes/readme.md', 'assets/thinking-LICENSE.txt', 'apps/mobile/LICENSE', 'LICENSE', 'src/index.ts'];
  assert.deepEqual(matchingFiles(paths, 'license'), ['LICENSE', 'apps/mobile/LICENSE', 'assets/thinking-LICENSE.txt', 'license-notes/readme.md']);
  assert.deepEqual(matchingFiles(paths, 'apps/mobile'), ['apps/mobile/LICENSE']);
  assert.deepEqual(matchingFiles(paths, 'missing'), []);
  assert.equal(matchingFiles(Array.from({ length: 200 }, (_, n) => `src/${n}.ts`), '').length, 50);
  assert.equal(fileMentionText('apps/mobile/LICENSE'), '@apps/mobile/LICENSE');
  assert.equal(fileMentionText('docs/License notes.md'), '@"docs/License notes.md"');
  assert.equal(fileMentionText('docs/a"b.md'), '@"docs/a\\"b.md"');
});
