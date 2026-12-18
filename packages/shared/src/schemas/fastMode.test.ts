import test from 'node:test';
import assert from 'node:assert/strict';
import { AgentModelOptionSchema, HarnessRequestSchema } from './harness.js';

test('Code opts into Fast for one exact provider and model', () => {
  const request = { id: '019c3705-bee7-7d39-aed8-18bfd0344ae1', kind: 'code', repoId: 'repo', prompt: 'test' };
  assert.equal('fastMode' in HarnessRequestSchema.parse(request), false);
  for (const provider of ['codex', 'claude']) {
    const fastMode = { provider, model: 'model-1' };
    const parsed = HarnessRequestSchema.parse({ ...request, fastMode, queue: true, resume: 'old' });
    assert.equal(parsed.kind, 'code');
    assert.deepEqual(parsed.fastMode, fastMode);
  }
  for (const fastMode of [true, 'fast', { provider: 'other', model: 'model' }, { provider: 'claude', model: ' ' },
    { provider: 'codex' }, { provider: 'codex', model: 'model', tier: 'ultrafast' }])
    assert.equal(HarnessRequestSchema.safeParse({ ...request, fastMode }).success, false);
});

test('model catalogs preserve explicit support and leave older responses unknown', () => {
  const model = { id: 'model', label: 'Model', efforts: [] };
  assert.deepEqual(AgentModelOptionSchema.parse(model), model);
  for (const supportsFastMode of [false, true])
    assert.equal(AgentModelOptionSchema.parse({ ...model, supportsFastMode }).supportsFastMode, supportsFastMode);
});
