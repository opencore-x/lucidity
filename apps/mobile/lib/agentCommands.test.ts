import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAgentCommand } from '@lucidity/shared';
import { agentCommandHints, agentCommandCompletion, commandDraftProblem } from './agentCommands';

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

test('slash hints filter names and aliases without intercepting arguments or paths', () => {
  const commands = [
    { name: 'compact', description: 'Free context', argumentHint: 'instructions' },
    { name: 'clear', description: 'Reset', argumentHint: '', aliases: ['new'] },
    {
      name: 'project:Audit_tests',
      description: 'Audit',
      argumentHint: '<scope>',
      aliases: ['audit'],
    },
  ];
  assert.equal(agentCommandHints('/', commands)?.length, 3);
  assert.deepEqual(
    agentCommandHints('/NE', commands)?.map((c) => c.name),
    ['new']
  );
  assert.deepEqual(
    agentCommandHints(' /project:A', commands)?.map((c) => c.name),
    ['project:Audit_tests']
  );
  assert.deepEqual(agentCommandHints('/missing', commands), []);
  for (const text of ['ordinary /text', '/compact keep tests', '/Users/name/project', '/clear '])
    assert.equal(agentCommandHints(text, commands), null);
  assert.equal(agentCommandCompletion('AUDIT', commands), '/audit ');
  assert.equal(agentCommandCompletion('clear', commands), '/clear');
  assert.equal(commandDraftProblem('/project:Audit_tests src', { ...ready, commands }), undefined);
  assert.equal(
    commandDraftProblem('/verify the changes', {
      ...ready,
      commands: [{ name: 'verify', description: '', argumentHint: '', acceptsArguments: true }],
    }),
    undefined
  );
});


test('a computer-advertised review can start a conversation without enabling native session commands', () => {
  const state = { enabled: true, busy: false, images: 0, loading: false,
    commands: [{ name: 'review', description: 'Review', argumentHint: '[instructions]', startsConversation: true },
      { name: 'compact', description: 'Compact', argumentHint: '' }] };
  assert.equal(commandDraftProblem('/review the current change', state), undefined);
  assert.match(commandDraftProblem('/compact', state)!, /Start a conversation/);
});

test('Codex clear alias stays visible and completes as typed', () => {
  const commands = [
    { name: 'new', aliases: ['clear'], description: 'Start fresh context', argumentHint: '', clearsContext: true },
    { name: 'compact', description: 'Free context', argumentHint: '' },
  ];
  for (const draft of ['/cl', '/clear', '/CLEAR']) {
    const hints = agentCommandHints(draft, commands)!;
    assert.equal(hints.length, 1);
    assert.equal(hints[0]!.name, 'clear');
    const completion = agentCommandCompletion(hints[0]!.name, commands);
    assert.equal(completion, '/clear');
    assert.equal(commandDraftProblem(completion, { ...ready, commands }), undefined);
  }
  assert.equal(agentCommandCompletion('NEW', commands), '/new');
  assert.equal(agentCommandHints('/new', commands)?.[0]?.name, 'new');
});
