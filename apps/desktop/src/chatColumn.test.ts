import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_COLUMN_MAX, CHAT_COLUMN_MIN, chatColumnKey, chatColumnWidth, parseChatColumn, readChatColumn } from './chatColumn.js';

test('numbers are kept and clamped to the allowed range', () => {
  assert.equal(parseChatColumn('1000'), 1000);
  assert.equal(parseChatColumn(' 900 '), 900);
  assert.equal(parseChatColumn('100'), CHAT_COLUMN_MIN);
  assert.equal(parseChatColumn('99999'), CHAT_COLUMN_MAX);
});

test('anything that is not a whole number is ignored', () => {
  for (const text of ['', 'abc', '12px', '-900', '1e3', '900.5', '123456']) assert.equal(parseChatColumn(text), undefined, text);
});

test('a stored value is read back, and a bad or missing one is ignored', () => {
  const store = (value: string | null) => ({ getItem: (key: string) => key === chatColumnKey ? value : null });
  assert.equal(readChatColumn(store('1200')), 1200);
  assert.equal(readChatColumn(store('50')), CHAT_COLUMN_MIN);
  assert.equal(readChatColumn(store('wide')), undefined);
  assert.equal(readChatColumn(store(null)), undefined);
  assert.equal(readChatColumn({ getItem: () => { throw Error('storage unavailable'); } }), undefined);
});

test('the column never exceeds the pane', () => {
  assert.equal(chatColumnWidth(1400), 'min(1400px, calc(100% - 56px))');
});
