import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { detectRequestIntent } from './detectRequestIntent';

describe('detectRequestIntent', () => {
  test('the phrasings people would actually say', () => {
    const cases: [string, string][] = [
      ['raise a ticket for 4 LED bulbs for K32C', '4 LED bulbs for K32C'],
      ['Raise a procurement ticket for cable ties', 'cable ties'],
      ['can you create a new request for a torque wrench', 'a torque wrench'],
      ['hey Lucid, file a ticket for 2 extension leads', '2 extension leads'],
      ['I need to order 50 M8 bolts', '50 M8 bolts'],
      ['order me a label printer', 'a label printer'],
      ['procurement: safety goggles', 'safety goggles'],
      ['put in a request for a step ladder', 'a step ladder'],
    ];
    for (const [spoken, remainder] of cases) {
      const intent = detectRequestIntent(spoken);
      assert.ok(intent, spoken);
      assert.equal(intent.remainder, remainder, spoken);
    }
  });

  test('a bare "raise a ticket" opens an empty card', () => {
    for (const spoken of ['raise a ticket', 'create a new request', 'raise a procurement ticket']) {
      const intent = detectRequestIntent(spoken);
      assert.ok(intent, spoken);
      assert.equal(intent.remainder, '', spoken);
    }
  });

  test('a false positive is worse than a miss, so these stay chat turns', () => {
    // Each of these contains a trigger word and is plainly not asking for anything.
    // Getting one of them wrong hijacks something meant for Lucid and puts a form
    // in front of someone who asked a question.
    const notRequests = [
      'how do I raise a ticket',
      'what happened to the request for bulbs',
      'show me my open requests',
      'list the tickets for K32C',
      'I need to order the list by date',
      'we did that in order to finish on time',
      'when will the procurement request be approved',
      'summarise what I did yesterday',
      'what is on my plate today',
    ];
    for (const spoken of notRequests) {
      assert.equal(detectRequestIntent(spoken), null, spoken);
    }
  });

  test('empty input is not an intent', () => {
    assert.equal(detectRequestIntent(''), null);
    assert.equal(detectRequestIntent('   '), null);
  });
});
