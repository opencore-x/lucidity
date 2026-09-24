import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAgentCommand } from '@lucidity/shared';
import { commandDraftProblem } from './agentCommands';

const ready = {
  enabled: true,
  sessionId: 'session',
  busy: false,
  images: 0,
  loading: false,
  commands: [{ name: 'compact', description: '', argumentHint: '' }],
};
test('commands occupy a message, while paths and ordinary prose stay unchanged', () => {
  assert.deepEqual(parseAgentCommand(' /compact preserve the plan\nand tests '), {
    name: 'compact',
    arguments: 'preserve the plan\nand tests',
  });
  assert.equal(parseAgentCommand('/Users/name/project'), undefined);
  assert.equal(parseAgentCommand('Please use /compact'), undefined);
  assert.equal(commandDraftProblem('ordinary prompt', { ...ready, busy: true }), undefined);
});
test('unsupported, disconnected, busy, fresh, and attachment commands keep their drafts', () => {
  assert.equal(commandDraftProblem('/compact', ready), undefined);
  assert.match(commandDraftProblem('/clear', ready)!, /not available/);
  assert.match(
    commandDraftProblem('/compact', { ...ready, error: 'Reconnect first' })!,
    /Reconnect/
  );
  assert.match(commandDraftProblem('/compact', { ...ready, busy: true })!, /current response/);
  assert.match(
    commandDraftProblem('/compact', { ...ready, sessionId: undefined })!,
    /Start a conversation/
  );
  assert.match(commandDraftProblem('/compact', { ...ready, images: 1 })!, /attachments/);
  assert.match(commandDraftProblem('/compact keep tests', ready)!, /does not accept arguments/);
  assert.match(commandDraftProblem('/', ready)!, /full name/);
});
test('Claude aliases and compaction instructions follow the advertised catalog', () => {
  const commands = [
    { name: 'clear', aliases: ['reset'], description: '', argumentHint: '', clearsContext: true },
    { name: 'compact', description: '', argumentHint: 'instructions' },
  ];
  assert.equal(commandDraftProblem('/reset', { ...ready, commands }), undefined);
  assert.equal(
    commandDraftProblem('/compact preserve pending work', { ...ready, commands }),
    undefined
  );
});
