import assert from 'node:assert/strict';
import test from 'node:test';
import { CrashTimeline } from './crashTimeline.js';

test('a bounded crash timeline pairs responses by peer and keeps verification reads identifiable', () => {
  let time = 10;
  const timeline = new CrashTimeline(() => time++, 5);
  timeline.ready('observer');
  timeline.request('observer', 'fixture-query', 1, 'workbench');
  timeline.response('sender', 'fixture-query', () => assert.fail('a different peer cannot answer the query'));
  timeline.response('observer', 'fixture-query', lane => {
    assert.equal(lane, 1);
    return 'no-terminal';
  });
  timeline.request('sender', 'fixture-query', 0, 'verification');
  timeline.projection('observer', 1);
  timeline.response('sender', 'fixture-query', () => 'terminal');
  const { points, omitted, unansweredTracedQueries } = timeline.snapshot();
  assert.deepEqual(points.map(({ stage, peer, ms }) => [stage, peer, ms]), [
    ['runtimeReady', 'observer', 1], ['historyRequest', 'observer', 2],
    ['historyResponse', 'observer', 3], ['historyRequest', 'sender', 4],
    ['firstProjection', 'observer', 5],
  ]);
  assert.deepEqual(points[2], { stage: 'historyResponse', peer: 'observer', lane: 1,
    query: 1, source: 'workbench', outcome: 'no-terminal', ms: 3 });
  assert.equal(omitted, 1);
  assert.equal(unansweredTracedQueries, 0);
});
