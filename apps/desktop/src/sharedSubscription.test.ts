import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sharedSubscription } from './sharedSubscription.js';

test('consumers share one transport event and release it after the last unmount', () => {
  let deliver!: (event: object) => void, connections = 0, disconnections = 0;
  const subscribe = sharedSubscription<object>(listener => {
    connections++; deliver = listener;
    return () => { disconnections++; };
  }, error => { throw error; });
  const received: object[] = [];
  const listener = (event: object) => received.push(event);
  const first = subscribe(listener), second = subscribe(listener);
  const event = { workspaces: ['cached histories'] };
  deliver(event);
  assert.equal(connections, 1);
  assert.deepEqual(received, [event, event]);
  assert.equal(received[0], received[1]);
  first(); first();
  assert.equal(disconnections, 0);
  deliver(event);
  assert.equal(received.length, 3);
  second();
  assert.equal(disconnections, 1);
  const remounted = subscribe(listener);
  assert.equal(connections, 2);
  remounted();
  assert.equal(disconnections, 2);
});

test('a failed consumer cannot block snapshots or close/draft-save events for others', () => {
  let deliver!: (event: string) => void;
  const errors: unknown[] = [], received: string[] = [];
  const subscribe = sharedSubscription<string>(listener => { deliver = listener; return () => {}; }, error => errors.push(error));
  const failure = new Error('consumer failed');
  const stop = subscribe(() => { throw failure; });
  subscribe(event => received.push(event));
  deliver('snapshot'); deliver('prepareClose');
  assert.deepEqual(received, ['snapshot', 'prepareClose']);
  assert.deepEqual(errors, [failure, failure]);
  stop(); deliver('connection');
  assert.deepEqual(received, ['snapshot', 'prepareClose', 'connection']);
  assert.equal(errors.length, 2);
});
