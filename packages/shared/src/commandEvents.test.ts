import assert from 'node:assert/strict';
import test from 'node:test';
import { CommandEventSchema, UpdateCommandEventSchema } from './commands.js';

test('a handoff keeps its source and accepts the elapsed time of a long agent turn', () => {
  const event = {
    id: '01a0dd90-0000-7000-8000-000000000002', mode: 'chat', heard: 'Plan my week', handledBy: 'lucid',
    outcome: 'sent', rule: 'handoff:auto:v1', turnId: '01a0dd90-0000-7000-8000-000000000003',
    replyTo: '01a0dd90-0000-7000-8000-000000000001', target: { kind: 'agent', id: 'claude' },
  };
  assert.deepEqual(CommandEventSchema.parse(event), event);
  assert.deepEqual(UpdateCommandEventSchema.parse({ outcome: 'cancelled', ms: 900_000 }), { outcome: 'cancelled', ms: 900_000 });
  assert.equal(UpdateCommandEventSchema.safeParse({ outcome: 'answered', ms: -1 }).success, false);
  assert.equal(UpdateCommandEventSchema.safeParse({ outcome: 'answered', ms: 90_000_000 }).success, false);
});
