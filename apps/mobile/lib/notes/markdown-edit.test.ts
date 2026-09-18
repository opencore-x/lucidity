import assert from 'node:assert/strict';
import test from 'node:test';
import { insertMarkdown } from './markdown-edit';

test('formatting preserves surrounding text and selects the wrapped words', () => {
  const result = insertMarkdown('A small idea.', { start: 2, end: 7 }, 'bold');
  assert.equal(result.text, 'A **small** idea.');
  assert.equal(result.text.slice(result.selection.start, result.selection.end), 'small');
  const link = insertMarkdown('Read the plan', { start: 9, end: 13 }, 'link');
  assert.equal(link.text, 'Read the [plan](https://)');
  assert.equal(link.text.slice(link.selection.start, link.selection.end), 'https://');
});

test('line controls operate on the current line and preserve Unicode offsets', () => {
  const result = insertMarkdown('First\n📝 plan', { start: 9, end: 13 }, 'heading');
  assert.equal(result.text, 'First\n## 📝 plan');
  assert.equal(result.text.slice(result.selection.start, result.selection.end), 'plan');
  assert.equal(insertMarkdown('First\nplan', { start: 6, end: 6 }, 'list').text, 'First\n- plan');
  assert.equal(insertMarkdown('line', { start: 0, end: 0 }, 'heading').text, '## line');
});
