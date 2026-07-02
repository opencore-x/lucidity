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

test('ask request parses and defaults senderKind to human', () => {
  const parsed = HarnessRequestSchema.parse({ id: ID, kind: 'ask', prompt: 'what now?' });
  assert.equal(parsed.kind, 'ask');
  assert.equal(parsed.senderKind, 'human');
});

test('briefing request needs no payload beyond the envelope', () => {
  const parsed = HarnessRequestSchema.parse({ id: ID, kind: 'briefing', senderKind: 'agent' });
  assert.equal(parsed.kind, 'briefing');
  assert.equal(parsed.senderKind, 'agent');
});

test('ask request rejects an empty prompt', () => {
  assert.throws(() => HarnessRequestSchema.parse({ id: ID, kind: 'ask', prompt: '' }));
});

test('unknown request kind is rejected', () => {
  assert.throws(() => HarnessRequestSchema.parse({ id: ID, kind: 'delete-everything' }));
});

test('journal response carries entries and an optional cursor', () => {
  const parsed = HarnessResponseSchema.parse({
    requestId: ID,
    kind: 'journal',
    entries: [{ id: 'r1', kind: 'briefing', title: 'Today', body: '...', createdAt: '2026-06-29T08:00:00Z' }],
    nextBefore: '2026-06-29T08:00:00Z',
  });
  assert.equal(parsed.kind, 'journal');
  assert.equal(parsed.kind === 'journal' && parsed.entries.length, 1);
});

test('code request carries repoId + prompt (never a path)', () => {
  const parsed = HarnessRequestSchema.parse({ id: ID, kind: 'code', repoId: 'lucidity', prompt: 'fix the flaky test' });
  assert.equal(parsed.kind, 'code');
  assert.equal(parsed.kind === 'code' && parsed.repoId, 'lucidity');
});

test('code request rejects a missing repoId', () => {
  assert.throws(() => HarnessRequestSchema.parse({ id: ID, kind: 'code', prompt: 'do a thing' }));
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
  const res = ApprovalResponseSchema.parse({ type: 'approval_response', id: ID, decision: 'allow' });
  assert.equal(res.decision, 'allow');
  assert.throws(() => ApprovalResponseSchema.parse({ type: 'approval_response', id: ID, decision: 'maybe' }));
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
