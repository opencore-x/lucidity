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
  assert.equal(agentModelChoices(models)[0]?.description, 'Currently New model');
  assert.match(agentModelDescription(models[1]!, models), /Suggested upgrade: New model/);
});

test('saved IDs survive alias resolution and missing/offline catalogs without substitution', () => {
  assert.ok(agentModelChoices(models, 'pinned-id').some((m) => m.id === 'pinned-id'));
  assert.deepEqual(
    agentModelChoices([], 'custom').map((m) => m.id),
    ['default', 'custom']
  );
});

test('a native default row keeps its live description, resolved ID, and effort capabilities', () => {
  const catalog = [
    {
      id: 'default',
      label: 'Default (recommended)',
      description: 'The current subscription default',
      resolvedId: 'future-model',
      efforts: ['low', 'max'],
      isDefault: true,
    },
  ];
  const choices = agentModelChoices(catalog);
  assert.equal(choices.length, 1);
  assert.equal(choices[0]?.label, 'Provider default');
  assert.equal(choices[0]?.description, catalog[0]!.description);
  assert.equal(choices[0]?.resolvedId, 'future-model');
  assert.equal(effortForModel(findAgentModel(catalog, 'default'), 'max'), 'max');
  assert.deepEqual(
    agentEffortChoices(choices[0]).map((e) => e.value),
    ['auto', 'low', 'max']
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

test('default descriptions do not repeat recommendations and advertised High/XHigh remain selectable', () => {
  const catalog = [
    {
      id: 'model-a',
      label: 'Model A',
      isDefault: true,
      efforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'],
    },
  ];
  const options = agentModelChoices(catalog, 'model-a');
  assert.equal(agentModelDescription(options[0]!, catalog), 'Currently Model A');
  for (const selection of ['default', 'model-a']) {
    const choices = agentEffortChoices(findAgentModel(catalog, selection));
    assert.ok(choices.some((option) => option.value === 'high' && option.label === 'High'));
    assert.ok(choices.some((option) => option.value === 'xhigh' && option.label === 'XHigh'));
  }
});
