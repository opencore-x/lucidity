import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StreamingText } from '../renderer/streamingText';

test('history is immediate; a burst advances in words and settles within 80ms', () => {
  const buffer = new StreamingText('History. ');
  assert.equal(buffer.visible, 'History. ');
  buffer.update('History. New words arrive in a single large network burst.', 0);
  const first = buffer.advance(32, 32);
  assert.ok(first.length > 'History. '.length && first.length < buffer.text.length);
  assert.ok(buffer.text.startsWith(first));
  assert.equal(buffer.advance(80, 32), buffer.text);
});

test('a partial trailing word waits briefly, then appears even if the provider pauses', () => {
  const buffer = new StreamingText('');
  buffer.update('hel', 0);
  assert.equal(buffer.advance(32, 32), '');
  buffer.update('hello ', 40);
  assert.equal(buffer.advance(72, 32), 'hello ');
  buffer.update('hello world', 80);
  assert.equal(buffer.advance(160, 32), 'hello world');
});

test('continuous arrivals cannot restart the reveal deadline and a delayed frame catches up', () => {
  const buffer = new StreamingText('');
  for (let now = 0; now < 80; now += 16) buffer.update(buffer.text + 'a', now);
  assert.equal(buffer.advance(80, 16), 'aaaaa');
  buffer.update('aaaaa More text after a busy render.', 90);
  assert.equal(buffer.advance(500, 410), buffer.text, 'a busy renderer must not replay an artificial backlog');
});

test('continuous bursts progress monotonically without losing Markdown or newlines', () => {
  const buffer = new StreamingText('');
  const chunks = ['## Heading\n\n', '**Bold** and ', '[a link](https://example.test)\n\n', '```ts\nconst x = 1;\n```'];
  let previous = '', source = '';
  for (let n = 0; n < 40; n++) {
    if (n % 10 === 0) { source += chunks[n / 10]; buffer.update(source, n * 32); }
    const next = buffer.advance(n * 32, 32);
    assert.ok(next.startsWith(previous));
    assert.ok(source.startsWith(next));
    previous = next;
  }
  assert.equal(buffer.flush(), chunks.join(''));
});

test('replacement and final correction cannot leak the old stream', () => {
  const buffer = new StreamingText('Old text');
  buffer.update('Old text still arriving', 0);
  buffer.advance(32, 32);
  buffer.update('Corrected answer', 50);
  assert.equal(buffer.visible, 'Corrected answer');
  buffer.update('Corrected answer, final.', 60);
  assert.equal(buffer.flush(), 'Corrected answer, final.');
});

test('long unbroken identifiers advance without splitting Unicode graphemes', () => {
  const buffer = new StreamingText('');
  const source = '👩🏽‍💻e\u0301'.repeat(50);
  const boundaries = new Set([...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(source)]
    .map(part => part.index + part.segment.length));
  buffer.update(source, 0);
  for (let now = 32; now <= 256; now += 32) {
    const visible = buffer.advance(now, 32);
    assert.ok(boundaries.has(visible.length));
  }
  assert.equal(buffer.visible, source);
});
