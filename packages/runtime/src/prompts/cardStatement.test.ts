import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCardStatement } from './cardStatement.js';
import {
  parseBoards,
  splitBriefingOutput,
  BOARD_DELIMITER,
} from './briefing.js';

test('AI places icons and emphasis while the plain sentence remains complete', () => {
  assert.deepEqual(
    parseCardStatement('Your [icon:arrow] **next release** is close.'),
    {
      text: 'Your next release is close.',
      segments: [
        { text: 'Your ', emphasis: false },
        { symbol: 'arrow' },
        { text: 'next release', emphasis: true },
        { text: ' is close.', emphasis: false },
      ],
    },
  );
});

test('styled bodies coexist with task metadata and never format the notification', () => {
  const result = splitBriefingOutput(
    `Review the release today.\n${BOARD_DELIMITER}\n[SHIPPING]\n[TASK: task-1]\n[icon:arrow] **Review the release** today.`,
    [{ id: 'task-1' }],
  );
  assert.equal(result.briefing, 'Review the release today.');
  assert.equal(result.boards[0]?.label, 'SHIPPING');
  assert.equal(result.boards[0]?.taskId, 'task-1');
  assert.equal(result.boards[0]?.text, 'Review the release today.');
  assert.deepEqual(result.boards[0]?.segments?.[0], { symbol: 'arrow' });
  assert.equal(
    parseBoards('[icon:clock] **Two tasks** are due.')[0]?.label,
    undefined,
  );
});

test('unknown icons, unfinished emphasis, and decoration-only cards degrade gracefully', () => {
  assert.deepEqual(parseCardStatement('[icon:rocket] Ship **the release.'), {
    text: 'Ship the release.',
  });
  assert.deepEqual(parseBoards('[WORK] [icon:arrow] ** **'), []);
  assert.deepEqual(parseCardStatement('A plain card.'), {
    text: 'A plain card.',
  });
});

test('formatting cannot spend more than two icons or hide text when its run limit is exceeded', () => {
  const limited = parseCardStatement(
    '[icon:sun] **Today**, [icon:clock] two tasks; [icon:flag] one priority.',
  );
  assert.equal(
    limited.segments?.filter((segment) => 'symbol' in segment).length,
    2,
  );
  assert.equal(limited.text, 'Today, two tasks; one priority.');
  const long = parseCardStatement(
    Array.from({ length: 70 }, () => '**word** rest').join(' '),
  );
  assert.equal(long.segments, undefined);
  assert.equal(
    long.text,
    Array.from({ length: 70 }, () => 'word rest').join(' '),
  );
});

test('icons without emphasis do not dim the whole sentence', () => {
  const result = parseCardStatement('[icon:check] Nothing due.');
  assert.deepEqual(result.segments, [
    { symbol: 'check' },
    { text: 'Nothing due.', emphasis: true },
  ]);
});

test('an icon inside an emphasized phrase still renders as an icon', () => {
  assert.deepEqual(
    parseCardStatement('Start with **[icon:flag] the release**.'),
    {
      text: 'Start with the release.',
      segments: [
        { text: 'Start with ', emphasis: false },
        { symbol: 'flag' },
        { text: 'the release', emphasis: true },
        { text: '.', emphasis: false },
      ],
    },
  );
});
