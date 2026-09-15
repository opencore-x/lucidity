import assert from 'node:assert/strict';
import test from 'node:test';
import { workingLogText } from './workingLog';

test('the status reply appears once even when final deltas directly follow commentary', () => {
  const progress = 'I’ll check the current branch and working tree.';
  const answer = '- All requested changes are committed.\n- Branch: main.';
  assert.equal(workingLogText(progress + answer, answer), progress);
});

test('a reply with no progress does not create a duplicate working disclosure', () => {
  assert.equal(
    workingLogText('\n  Everything is committed.\n', 'Everything is committed.'),
    undefined
  );
});

test('separate progress survives when the final result was not streamed', () => {
  assert.equal(
    workingLogText('Checking files…\nTests passed.', 'Committed the fix.'),
    'Checking files…\nTests passed.'
  );
});

test('saved and replayed working logs retain progress without adding another answer', () => {
  const answer = 'Committed the fix.';
  const savedLog = 'Checking files…\n\n' + answer + '\n';
  const recoveredLog = workingLogText(savedLog, answer);
  assert.equal(recoveredLog, 'Checking files…');
  assert.equal(workingLogText(recoveredLog, answer), recoveredLog);
});

test('matching words inside progress and code indentation are preserved', () => {
  const progress = 'The expected answer is Done.\n    verify_result()';
  assert.equal(workingLogText(progress + '\n\nDone.', 'Done.'), progress);
  assert.equal(
    workingLogText('    inspect_workspace()\n\nDone.', 'Done.'),
    '    inspect_workspace()'
  );
});

test('empty results and partial matches do not discard progress', () => {
  assert.equal(workingLogText('Still checking the files.', ''), 'Still checking the files.');
  assert.equal(
    workingLogText('The result is ready.', 'result is ready. More details.'),
    'The result is ready.'
  );
  assert.equal(workingLogText(undefined, 'Done.'), undefined);
  assert.equal(workingLogText(' \n ', 'Done.'), undefined);
});
