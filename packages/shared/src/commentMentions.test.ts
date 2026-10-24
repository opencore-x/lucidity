import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commentMentionTokens, commentMentionQuery } from './commentMentions.js';

test('mentions preserve ranges and normalize handles, without matching email or longer names', () => {
  const text = 'Hello (@Himanshu), @bob! bob@example.com @abcdefghijklmnopqrstuvwxyz @___';
  assert.deepEqual(commentMentionTokens(text).map((t) => [t.handle, text.slice(t.start, t.end)]),
    [['himanshu', '@Himanshu'], ['bob', '@bob']]);
});
test('code, escapes, URLs and markdown destinations do not ping people', () => {
  const text = '`@bob`\n```ts\n@alice\n```\n~~~\n@bob\n~~~\nhttps://example.com/@bob [site](https://host/@bob) \\@bob @carol';
  assert.deepEqual(commentMentionTokens(text).map((t) => t.handle), ['carol']);
});
test('autocomplete only completes an active handle at the end of the draft', () => {
  assert.deepEqual(commentMentionQuery('Please @Hi'), { start: 7, query: 'hi' });
  assert.deepEqual(commentMentionQuery('@'), { start: 0, query: '' });
  assert.equal(commentMentionQuery('mail@hi'), null);
  assert.equal(commentMentionQuery('@bob '), null);
});
