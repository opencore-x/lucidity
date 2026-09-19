import test from 'node:test';
import assert from 'node:assert/strict';
import { connStateOf } from '../components/native/connState';

test('a connected observer still offers Use here even while the computer is online', () => {
  assert.equal(connStateOf('open', true, null, 'rejected'), 'otherDevice');
  assert.equal(connStateOf('open', false, null, 'rejected'), 'otherDevice');
  assert.equal(connStateOf('closed', false, 4409, 'evicted'), 'otherDevice');
});

test('restored control clears the conflict without hiding connection failures', () => {
  assert.equal(connStateOf('open', true, null, null), 'healthy');
  assert.equal(connStateOf('open', false, null, null), 'daemonOffline');
  assert.equal(connStateOf('connecting', false, null, null), 'connecting');
  assert.equal(connStateOf('closed', false, 4401, null), 'unauthorized');
  assert.equal(connStateOf('closed', false, 1006, null), 'unreachable');
});
