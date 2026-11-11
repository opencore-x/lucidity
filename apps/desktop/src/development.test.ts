import assert from 'node:assert/strict';
import test from 'node:test';
import { developmentOrigin } from './development.js';

test('only unpackaged builds can proxy assets to a loopback development server', () => {
  assert.equal(developmentOrigin(false, 'http://127.0.0.1:5173'), 'http://127.0.0.1:5173');
  assert.equal(developmentOrigin(false), undefined);
  assert.equal(developmentOrigin(true, 'https://untrusted.example'), undefined);
  for (const url of ['https://127.0.0.1:5173', 'http://example.test:5173', 'http://127.0.0.1',
    'http://user@127.0.0.1:5173', 'http://127.0.0.1:5173/path', 'http://127.0.0.1:5173/?x=1']) {
    assert.throws(() => developmentOrigin(false, url));
  }
});
