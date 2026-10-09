import test from 'node:test';
import assert from 'node:assert/strict';
import { isObjectionableMessage } from './messageFilter.js';

test('filters direct abuse before sending, including common Unicode and spelling evasion', () => {
  for (const text of ['I WILL KILL YOU!', 'i will k1ll you', 'ｋｉｌｌ yourself', 'kill\u200byourself', 'kill\u200b yourself']) {
    assert.equal(isObjectionableMessage(text), true, text);
  }
  for (const text of ['Can you kill the process?', 'Hello!', 'Meeting at 10:30', 'Scunthorpe']) {
    assert.equal(isObjectionableMessage(text), false, text);
  }
});
