import test from 'node:test';
import assert from 'node:assert/strict';
import {
  agentModelChoices,
  agentEffortChoices,
  effortForModel,
  findAgentModel,
  agentModelDescription,
} from './agentModels';

const models = [
  {
    id: 'alias',
    resolvedId: 'pinned-id',
    label: 'New model',
    efforts: ['low', 'max'],
    defaultEffort: 'low',
    isDefault: true,
  },
  { id: 'old', label: 'Old model', efforts: [], upgrade: 'alias' },
];

test('catalog recommendations work without any known model names', () => {
  assert.equal(findAgentModel(models, 'default'), models[0]);
  assert.equal(findAgentModel(models, 'pinned-id'), models[0]);
  assert.equal(agentModelChoices(models)[0]?.description, 'Recommended: New model');
  assert.match(agentModelDescription(models[1]!, models), /Suggested upgrade: New model/);
});

test('saved IDs survive alias resolution and missing/offline catalogs without substitution', () => {
  assert.ok(agentModelChoices(models, 'pinned-id').some((m) => m.id === 'pinned-id'));
  assert.deepEqual(
    agentModelChoices([], 'custom').map((m) => m.id),
    ['default', 'custom']
  );
});

test('effort selection preserves valid choices and uses recommendations when invalid', () => {
  assert.equal(effortForModel(models[0], 'max'), 'max');
  assert.equal(effortForModel(models[0], 'auto'), 'auto');
  assert.equal(effortForModel(models[0], 'high'), 'low');
  assert.equal(effortForModel(models[1], 'high'), 'auto');
  assert.equal(effortForModel(undefined, 'high'), 'auto');
  assert.equal(effortForModel({ ...models[0]!, defaultEffort: 'future' }, 'high'), 'auto');
  assert.deepEqual(
    agentEffortChoices(models[1]).map((e) => e.value),
    ['auto']
  );
  assert.deepEqual(
    agentEffortChoices(models[0]).map((e) => e.value),
    ['auto', 'low', 'max']
  );
});
