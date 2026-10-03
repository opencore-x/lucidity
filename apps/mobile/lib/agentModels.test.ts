import test from 'node:test';
import assert from 'node:assert/strict';
import {
  agentModelChoices,
  agentEffortChoices,
  effortForModel,
  findAgentModel,
  agentModelDescription,
  agentModelLabel,
  composerModelPreferences,
} from './agentModels';
import { effortLabel, EFFORT_OPTIONS } from '@lucidity/shared';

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
  assert.equal(choices[0]?.label, 'future-model · Automatic');
  assert.equal(choices[0]?.description, catalog[0]!.description);
  assert.equal(choices[0]?.resolvedId, 'future-model');
  assert.equal(effortForModel(findAgentModel(catalog, 'default'), 'max'), 'max');
  assert.deepEqual(
    agentEffortChoices(choices[0]).map((e) => e.value),
    ['auto', 'low', 'max']
  );
});

test('composer resolves automatic Codex and Claude selections to provider and model version', () => {
  const codex = [{ id: 'gpt-5.4', label: 'GPT-5.4', isDefault: true, efforts: [] }];
  const claude = [
    {
      id: 'default',
      label: 'Default (recommended)',
      resolvedId: 'claude-opus-4-6',
      isDefault: true,
      efforts: [],
    },
    { id: 'opus', label: 'Opus 4.6', resolvedId: 'claude-opus-4-6', efforts: [] },
  ];
  assert.equal(agentModelLabel('codex', codex, 'default'), 'Codex GPT-5.4');
  assert.equal(agentModelLabel('claude', claude, 'default'), 'Claude Opus 4.6');
  assert.equal(agentModelLabel('claude', claude, 'opus'), 'Claude Opus 4.6');
  assert.equal(agentModelLabel('claude', claude, 'claude-opus-4-6'), 'Claude Opus 4.6');
  assert.equal(agentModelLabel('claude', [claude[0]!], 'default'), 'Claude Opus 4.6');
  assert.equal(agentModelChoices(claude, 'default')[0]?.label, 'Opus 4.6 · Automatic');
});

test('labels retain explicit versions offline and never invent an unavailable version', () => {
  assert.equal(agentModelLabel('codex', [], 'gpt-5.4'), 'Codex GPT-5.4');
  assert.equal(agentModelLabel('claude', [], 'claude-sonnet-4-6'), 'Claude Sonnet 4.6');
  assert.equal(agentModelLabel('codex', [], 'default', true), 'Codex · Loading model…');
  assert.equal(agentModelLabel('codex', [], 'default'), 'Codex · Model unavailable');
  assert.equal(agentModelLabel(undefined, [], undefined, true), 'Loading model…');
  const named = [{ id: 'opus', label: 'Claude Opus 4.6', efforts: [] }];
  assert.equal(agentModelLabel('claude', named, 'opus'), 'Claude Opus 4.6');
  assert.ok(!agentModelChoices([]).some((m) => /provider default/i.test(m.label)));
  assert.ok(!EFFORT_OPTIONS.some((option) => /provider default/i.test(option.label)));
  assert.equal(effortLabel('auto'), 'Automatic');
  assert.equal(effortLabel(undefined), 'Automatic');
  assert.equal(effortLabel('xhigh'), 'XHigh');
});

test('composer follows role settings and retained session overrides across provider switches', () => {
  const config = {
    codeProvider: 'codex' as const,
    codeModel: 'gpt-5.4',
    codeEffort: 'xhigh' as const,
    chatProvider: 'claude' as const,
    chatModel: 'sonnet',
    chatEffort: 'auto' as const,
  };
  const resume =
    'lucidity-session:' +
    Buffer.from(
      JSON.stringify({
        provider: 'claude',
        id: 'thread',
        model: 'opus',
        effort: 'high',
      })
    ).toString('base64url');
  assert.deepEqual(composerModelPreferences(config, 'code'), {
    provider: 'codex',
    model: 'gpt-5.4',
    effort: 'xhigh',
  });
  assert.deepEqual(composerModelPreferences(config, 'chat'), {
    provider: 'claude',
    model: 'sonnet',
    effort: 'auto',
  });
  assert.deepEqual(composerModelPreferences(config, 'code', 'claude', resume), {
    provider: 'claude',
    model: 'opus',
    effort: 'high',
  });
  assert.deepEqual(composerModelPreferences(config, 'code', 'claude'), {
    provider: 'claude',
    model: 'default',
    effort: 'auto',
  });
  assert.deepEqual(composerModelPreferences(config, 'code', 'codex', resume), {
    provider: 'codex',
    model: 'gpt-5.4',
    effort: 'xhigh',
  });
  assert.deepEqual(
    composerModelPreferences({ ...config, chatModel: 'default' }, 'chat', 'claude', resume),
    {
      provider: 'claude',
      model: 'opus',
      effort: 'high',
    }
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


test('the picker shows the resolved Opus generation while retaining its SDK alias', () => {
  const catalog = [{ id: 'opus', label: 'Opus', resolvedId: 'claude-opus-5-5', efforts: ['high'] }];
  const selected = agentModelChoices(catalog).find((m) => m.id === 'opus');
  assert.equal(selected?.label, 'Opus 5.5');
  assert.equal(selected?.id, 'opus');
});
