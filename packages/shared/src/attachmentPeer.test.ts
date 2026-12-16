import test from 'node:test';
import assert from 'node:assert/strict';
import { dataDescription } from './attachmentPeer.js';

const offer = [
  'a=ice-ufrag:abcd',
  'a=ice-pwd:' + 'x'.repeat(24),
  'a=fingerprint:sha-256 ' + Array(32).fill('01').join(':'),
  'a=setup:actpass',
  'a=candidate:1 1 udp 123 192.168.1.2 50000 typ host',
].join('\r\n');

test('only a single data transport and bounded UDP candidates reach ICE', () => {
  const description = dataDescription(offer + '\r\nm=audio 1234 RTP/AVP 0', 'offer');
  assert.match(description, /m=application/);
  assert.doesNotMatch(description, /audio/);
  assert.throws(() => dataDescription(offer, 'answer'));
  assert.throws(() => dataDescription(offer + '\r\na=ice-ufrag:other', 'offer'));
  for (const value of ['127.0.0.1', '224.0.0.1', '169.254.1.1', 'localhost', '1.2.3.999'])
    assert.throws(() => dataDescription(offer.replace('192.168.1.2', value), 'offer'));
  assert.throws(() => dataDescription(offer.replace('50000', '53'), 'offer'));
  assert.match(dataDescription(offer.replace('typ host', 'typ srflx raddr 10.0.0.2 rport 60000'), 'offer'), /typ srflx/);
});
