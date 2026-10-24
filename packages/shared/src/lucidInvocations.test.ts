import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasLucidMention } from './lucidInvocations.js';

test('Lucid can be addressed in new prose without matching a person or email', () => {
  for (const text of ['@lucid help', 'Hey @Lucid, summarize this', '@bob please ask @lucid'])
    assert.equal(hasLucidMention(text), true, text);
  for (const text of ['@lucidity', '@lucid_person', '@bob', 'me@lucid.com', '\\@lucid', 'https://example.test/@lucid'])
    assert.equal(hasLucidMention(text), false, text);
});

test('examples, quoted history, and code never address Lucid', () => {
  for (const text of [
    '`@lucid`', '``@lucid``', '```ts\n@lucid\n```', '~~~\n@lucid\n~~~',
    '```\n@lucid', '> @lucid help', '> A quote\n@lucid lazy continuation',
    '    @lucid', '\t@lucid', 'He said "@lucid help"', '“@lucid help”',
    "'@lucid help'", '‘@lucid help’', '<code>@lucid</code>', '<pre>\n@lucid\n</pre>',
    '[example](https://example.test/@lucid)',
  ]) assert.equal(hasLucidMention(text), false, text);
  assert.equal(hasLucidMention('> @lucid example\n\n@lucid answer this'), true);
  assert.equal(hasLucidMention("@lucid explain Bob's message"), true);
});
