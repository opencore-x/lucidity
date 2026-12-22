import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HarnessRequestSchema,
  HarnessResponseSchema,
  HarnessStreamEventSchema,
  ApprovalRequestSchema,
  ApprovalResponseSchema,
} from './schemas/harness.js';

const ID = '019ea7c7-8446-75fa-b6fc-41c7e7cb7204';
const ID2 = '019ea7c7-8446-75fa-b6fc-41c7e7cb7205';

test('MCP status carries worktree scope and strips provider configuration', () => {
  const context = { repoId: 'fixture/repo', workerId: ID2 };
  const request = HarnessRequestSchema.parse({ id: ID, kind: 'mcp-status', provider: 'codex', context });
  assert.equal(request.kind, 'mcp-status');
  if (request.kind === 'mcp-status') assert.deepEqual(request.context, context);
  const response = { requestId: ID, kind: 'mcp-status', provider: 'codex', servers: [
    { name: 'Lucidity', status: 'connected', toolCount: 48, config: { secret: 'private' } },
  ] };
  const parsed = HarnessResponseSchema.parse(response);
  assert.equal(parsed.kind, 'mcp-status');
  if (parsed.kind === 'mcp-status') assert.deepEqual(parsed.servers, [{ name: 'Lucidity', status: 'connected', toolCount: 48 }]);
  assert.equal(HarnessResponseSchema.safeParse({ ...response, servers: [{ name: 'bad', status: 'connected', toolCount: -1 }] }).success, false);
});

test('ask request parses and defaults senderKind to human', () => {
  const parsed = HarnessRequestSchema.parse({
    id: ID,
    kind: 'ask',
    prompt: 'what now?',
  });
  assert.equal(parsed.kind, 'ask');
  assert.equal(parsed.senderKind, 'human');
});

test('briefing request needs no payload beyond the envelope', () => {
  const parsed = HarnessRequestSchema.parse({
    id: ID,
    kind: 'briefing',
    senderKind: 'agent',
  });
  assert.equal(parsed.kind, 'briefing');
  assert.equal(parsed.senderKind, 'agent');
});

test('ask request rejects an empty prompt', () => {
  assert.throws(() =>
    HarnessRequestSchema.parse({ id: ID, kind: 'ask', prompt: '' }),
  );
});

test('unknown request kind is rejected', () => {
  assert.throws(() =>
    HarnessRequestSchema.parse({ id: ID, kind: 'delete-everything' }),
  );
});

test('pull request carries the target turn id and defaults sinceSeq to 0', () => {
  const parsed = HarnessRequestSchema.parse({
    id: ID,
    kind: 'pull',
    targetId: ID2,
  });
  assert.equal(parsed.kind, 'pull');
  assert.equal(parsed.kind === 'pull' && parsed.targetId, ID2);
  assert.equal(parsed.kind === 'pull' && parsed.sinceSeq, 0);
});

test('pull request keeps an explicit sinceSeq and rejects a negative one', () => {
  const parsed = HarnessRequestSchema.parse({
    id: ID,
    kind: 'pull',
    targetId: ID2,
    sinceSeq: 7,
  });
  assert.equal(parsed.kind === 'pull' && parsed.sinceSeq, 7);
  assert.throws(() =>
    HarnessRequestSchema.parse({
      id: ID,
      kind: 'pull',
      targetId: ID2,
      sinceSeq: -1,
    }),
  );
});

test('journal response carries entries and an optional cursor', () => {
  const parsed = HarnessResponseSchema.parse({
    requestId: ID,
    kind: 'journal',
    entries: [
      {
        id: 'r1',
        kind: 'briefing',
        title: 'Today',
        body: '...',
        createdAt: '2026-06-29T08:00:00Z',
      },
    ],
    nextBefore: '2026-06-29T08:00:00Z',
  });
  assert.equal(parsed.kind, 'journal');
  assert.equal(parsed.kind === 'journal' && parsed.entries.length, 1);
});

test('code request carries repoId + prompt (never a path)', () => {
  const parsed = HarnessRequestSchema.parse({
    id: ID,
    kind: 'code',
    repoId: 'lucidity',
    prompt: 'fix the flaky test',
  });
  assert.equal(parsed.kind, 'code');
  assert.equal(parsed.kind === 'code' && parsed.repoId, 'lucidity');
});

test('code request rejects a missing repoId', () => {
  assert.throws(() =>
    HarnessRequestSchema.parse({ id: ID, kind: 'code', prompt: 'do a thing' }),
  );
});

test('code request carries an optional workspace mode, absent for a pre-#121 phone', () => {
  const base = {
    id: ID,
    kind: 'code' as const,
    repoId: 'lucidity',
    prompt: 'continue',
  };
  assert.equal(
    HarnessRequestSchema.parse(base).kind === 'code' &&
      HarnessRequestSchema.parse(base).mode,
    undefined,
  );

  const inPlace = HarnessRequestSchema.parse({ ...base, mode: 'in-place' });
  assert.equal(inPlace.kind === 'code' && inPlace.mode, 'in-place');

  assert.throws(() =>
    HarnessRequestSchema.parse({ ...base, mode: 'wherever' }),
  );
});

test('code request carries the branch the phone expects, for the daemon to check', () => {
  const parsed = HarnessRequestSchema.parse({
    id: ID,
    kind: 'code',
    repoId: 'lucidity',
    prompt: 'continue',
    mode: 'in-place',
    expectedBranch: 'feature/wip',
  });
  assert.equal(parsed.kind === 'code' && parsed.expectedBranch, 'feature/wip');
});

test("repos response carries each repo's live branch and in-place stance", () => {
  const parsed = HarnessResponseSchema.parse({
    requestId: ID,
    kind: 'repos',
    repos: [
      { id: 'opencore/lucidity', branch: 'main', allowInPlace: true },
      { id: 'legacy' }, // an older daemon: id only, no branch, no stance
    ],
  });
  assert.equal(parsed.kind === 'repos' && parsed.repos[0]?.branch, 'main');
  assert.equal(
    parsed.kind === 'repos' && parsed.repos[1]?.allowInPlace,
    undefined,
  );
});

test('approval request/response round-trip with a decision', () => {
  const req = ApprovalRequestSchema.parse({
    type: 'approval_request',
    id: ID,
    requestId: ID2,
    toolName: 'Bash',
    toolInput: { command: 'npm test' },
    cwd: '/repo',
  });
  assert.equal(req.toolName, 'Bash');
  const res = ApprovalResponseSchema.parse({
    type: 'approval_response',
    id: ID,
    decision: 'allow',
  });
  assert.equal(res.decision, 'allow');
  assert.throws(() =>
    ApprovalResponseSchema.parse({
      type: 'approval_response',
      id: ID,
      decision: 'maybe',
    }),
  );
});

test('stream events discriminate delta, tool_call, done, error', () => {
  for (const evt of [
    { type: 'delta', requestId: ID, text: 'hi' },
    { type: 'tool_call', requestId: ID, name: 'list_tasks', phase: 'start' },
    { type: 'done', requestId: ID, text: 'final', costUsd: 0.01 },
    { type: 'error', requestId: ID, message: 'boom' },
  ]) {
    assert.equal(HarnessStreamEventSchema.parse(evt).type, evt.type);
  }
});

test('model discovery metadata survives the shared wire parser', () => {
  const model = {
    id: 'future',
    label: 'Future',
    efforts: ['low'],
    resolvedId: 'future-v2',
    description: 'Available now',
    isDefault: true,
    defaultEffort: 'low',
    upgrade: 'future-v3',
  };
  const parsed = HarnessResponseSchema.parse({
    kind: 'models',
    requestId: ID,
    provider: 'codex',
    models: [model],
  });
  assert.equal(parsed.kind, 'models');
  if (parsed.kind === 'models') assert.deepEqual(parsed.models, [model]);
});


test('steering carries bounded image inputs without dropping them during parsing', () => {
  const image = { name: 'Screenshot.png', mediaType: 'image/png', dataBase64: 'aGVsbG8=' };
  const request = { id: ID, kind: 'steer', targetId: ID2, prompt: 'Look here', images: [image] };
  const parsed = HarnessRequestSchema.parse(request);
  assert.equal(parsed.kind, 'steer');
  assert.deepEqual(parsed.kind === 'steer' && parsed.images, [image]);
  assert.equal(HarnessRequestSchema.safeParse({ ...request, images: [{ ...image, name: undefined }] }).success, true);
  assert.equal(HarnessRequestSchema.safeParse({ ...request, images: [{ ...image, name: 'x'.repeat(256) }] }).success, false);
  assert.equal(HarnessRequestSchema.safeParse({ ...request, images: Array(7).fill(image) }).success, false);
  assert.equal(HarnessRequestSchema.safeParse({ ...request, images: [{ ...image, mediaType: 'text/plain' }] }).success, false);
  assert.equal(HarnessRequestSchema.safeParse({ ...request, images: [{ ...image, dataBase64: '' }] }).success, false);
  assert.equal(HarnessRequestSchema.safeParse({ ...request, images: [{ ...image, dataBase64: 'a'.repeat(5_000_001) }] }).success, false);
});

test('ask carries an optional model and effort scoped to one provider', () => {
  const base = { id: ID, kind: 'ask', prompt: 'List my automations' };
  const parsed = HarnessRequestSchema.parse({ ...base, provider: 'claude', modelPreferences: { provider: 'claude', model: 'sonnet', effort: 'medium' } });
  assert.deepEqual(parsed.kind === 'ask' && parsed.modelPreferences, { provider: 'claude', model: 'sonnet', effort: 'medium' });
  assert.equal(HarnessRequestSchema.safeParse({ ...base, modelPreferences: { provider: 'claude', model: 'sonnet', effort: 'loud' } }).success, false);
  assert.equal(HarnessRequestSchema.safeParse({ ...base, modelPreferences: { provider: 'gemini', model: 'x', effort: 'low' } }).success, false);
  const plain = HarnessRequestSchema.parse(base);
  assert.equal(plain.kind === 'ask' && plain.modelPreferences, undefined);
});

test('conversation search keeps its revision and scope through relay validation', () => {
  const request = { id: ID, kind: 'workspaces', command: { action: 'conversation-search',
    repoId: 'fixture/repo', checkout: true, revision: '0',
    conversationSearch: { kind: 'scan', query: 'marker', before: ID2 } } };
  const parsed = HarnessRequestSchema.parse(request);
  assert.equal(parsed.kind, 'workspaces');
  if (parsed.kind === 'workspaces') assert.deepEqual(parsed.command, request.command);
  for (const command of [
    { ...request.command, checkout: true, workerId: ID2 },
    { ...request.command, revision: undefined },
    { ...request.command, conversationSearch: undefined },
    { ...request.command, conversationSearch: { kind: 'scan', query: 'x'.repeat(513) } },
    { ...request.command, conversationSearch: { kind: 'context', query: 'marker' } },
  ]) assert.equal(HarnessRequestSchema.safeParse({ ...request, command }).success, false);
});

test('relay validation keeps an occurrence index and a newer scan cursor', () => {
  const base = { id: ID, kind: 'workspaces' };
  for (const conversationSearch of [
    { kind: 'occurrence', query: 'marker', turnId: ID2, index: 1 },
    { kind: 'scan-newer', query: 'marker', after: ID2 },
  ]) {
    const command = { action: 'conversation-search', repoId: 'fixture/repo', checkout: true, revision: '0', conversationSearch };
    const parsed = HarnessRequestSchema.parse({ ...base, command });
    assert.equal(parsed.kind, 'workspaces');
    assert.deepEqual(parsed.command.conversationSearch, conversationSearch);
  }
});
