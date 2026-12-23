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
    query: 1, source: 'workbench', phase: 'beforeReplacement', outcome: 'no-terminal', ms: 3 });
  assert.equal(omitted, 1);
  assert.equal(unansweredTracedQueries, 0);
});

test('outstanding reads retain their phase across replacement and per-peer readiness', () => {
  const timeline = new CrashTimeline(() => 0);
  timeline.request('observer', 'original', 1, 'workbench');
  timeline.restarting();
  timeline.request('observer', 'during-restart', 1, 'workbench');
  timeline.ready('sender');
  timeline.request('sender', 'after-ready', 2, 'verification');
  assert.deepEqual(timeline.snapshot().unansweredByPhase, {
    beforeReplacement: 1, beforePeerReady: 1, afterPeerReady: 1,
  });

  timeline.ready('observer');
  timeline.response('observer', 'original', () => 'terminal');
  assert.deepEqual(timeline.snapshot().unansweredByPhase, {
    beforeReplacement: 0, beforePeerReady: 1, afterPeerReady: 1,
  });
  assert.equal(timeline.snapshot().unansweredTracedQueries, 2);
  assert.equal(timeline.snapshot().points.at(-1)?.stage, 'historyResponse');
  assert.match(JSON.stringify(timeline.snapshot()), /"phase":"beforeReplacement","outcome":"terminal"/);
});
