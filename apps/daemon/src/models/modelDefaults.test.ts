import test from 'node:test';
import assert from 'node:assert/strict';
import type { AgentModelOption } from '@lucidity/shared';
import { applyModelDefault, latestInFamily, modelFamily, resolveModelDefault } from './modelDefaults.js';

const m = (id: string, label: string, efforts = ['low', 'medium', 'high'], extra: Partial<AgentModelOption> = {}): AgentModelOption => ({ id, label, efforts, ...extra });
const claude = [
  m('default', 'Default (recommended)', ['low', 'high'], { isDefault: true, resolvedId: 'claude-fable-5-2' }),
  m('opus', 'Opus 5.5'), m('fable', 'Fable 5.2'), m('sonnet', 'Sonnet 5.5', undefined, { resolvedId: 'claude-sonnet-5-5' }),
  m('claude-sonnet-5', 'Sonnet 5'), m('claude-sonnet-4-6', 'Sonnet 4.6', ['low', 'high']), m('haiku', 'Haiku 5.5'),
];
const codex = [m('gpt-6.2-sol', 'GPT-6.2-Sol', undefined, { isDefault: true, defaultEffort: 'low' }), m('gpt-6.2-astra', 'GPT-6.2-Astra'),
  m('gpt-6.1-terra', 'GPT-6.1 Terra'), m('gpt-6-sol', 'GPT-6-Sol'), m('gpt-6.10-sol', 'GPT-6.10-Sol')];

test('family and version come from the label', () => {
  assert.deepEqual(modelFamily('Sonnet 5.5'), { family: 'sonnet', version: [5, 5] });
  assert.deepEqual(modelFamily('GPT-6.2-Sol'), { family: 'sol', version: [6, 2] });
  assert.deepEqual(modelFamily('GPT-6.1 Terra'), { family: 'terra', version: [6, 1] });
  assert.equal(modelFamily('Default (recommended)'), undefined);
});

test('latest compares versions numerically, so 6.10 beats 6.2', () => {
  assert.equal(latestInFamily(claude, 'sonnet')!.id, 'sonnet');
  assert.equal(latestInFamily(codex, 'sol')!.id, 'gpt-6.10-sol');
  assert.equal(latestInFamily(codex.slice(0, 4), 'sol')!.id, 'gpt-6.2-sol');
});

test('without a saved choice Claude gets the latest Sonnet and Codex the latest Sol, both at high', () => {
  const a = resolveModelDefault('claude', claude)!;
  assert.deepEqual([a.model.id, a.effort, a.source], ['sonnet', 'high', 'latest']);
  const b = resolveModelDefault('codex', codex.slice(0, 4))!;
  assert.deepEqual([b.model.id, b.effort, b.source], ['gpt-6.2-sol', 'high', 'latest']);
});

test('a saved model or effort wins, and an unavailable one falls back to the computed default', () => {
  const saved = resolveModelDefault('codex', codex, { model: 'gpt-6.2-astra', effort: 'medium' })!;
  assert.deepEqual([saved.model.id, saved.effort, saved.source], ['gpt-6.2-astra', 'medium', 'saved']);
  assert.equal(resolveModelDefault('codex', codex, { model: 'gone', effort: 'ultra' })!.source, 'latest');
  assert.equal(resolveModelDefault('claude', claude, { model: 'default', effort: 'auto' })!.model.id, 'sonnet');
  assert.equal(resolveModelDefault('claude', claude, { effort: 'max' })!.effort, 'high', 'an effort the model lacks is ignored');
});

test('the catalog marks the user default instead of the provider recommendation', () => {
  const marked = applyModelDefault('claude', claude);
  assert.deepEqual(marked.filter(model => model.isDefault).map(model => model.id), ['sonnet']);
  const entry = marked.find(model => model.id === 'default')!;
  assert.equal(entry.label, 'Default (Sonnet 5.5)');
  assert.equal(entry.resolvedId, 'claude-sonnet-5-5');
  assert.equal(marked.find(model => model.id === 'sonnet')!.defaultEffort, 'high');
  const codexMarked = applyModelDefault('codex', codex, { model: 'gpt-6.2-astra' });
  assert.deepEqual(codexMarked.filter(model => model.isDefault).map(model => model.id), ['gpt-6.2-astra']);
  assert.equal(applyModelDefault('claude', [m('x', 'Mystery')]).length, 1, 'no known family leaves the provider list alone');
});

test('the saved default comes from the per-provider setting, else from the code model when this is the code provider', async () => {
  const { savedModelDefault } = await import('./modelDefaults.js');
  const base = { codeProvider: 'codex' as const, codeModel: 'gpt-6-astra', codeEffort: 'high' };
  assert.deepEqual(savedModelDefault(base, 'codex'), { model: 'gpt-6-astra', effort: 'high' });
  assert.deepEqual(savedModelDefault(base, 'claude'), { model: undefined, effort: undefined });
  assert.deepEqual(savedModelDefault({ ...base, modelDefaults: { codex: { model: 'gpt-6.2-sol' }, claude: { effort: 'max' } } }, 'codex'), { model: 'gpt-6.2-sol', effort: 'high' });
  assert.deepEqual(savedModelDefault({ ...base, modelDefaults: { claude: { model: 'opus', effort: 'max' } } }, 'claude'), { model: 'opus', effort: 'max' });
});

test('the default alias reflects Fast support of the selected model in either direction', () => {
  for (const supportsFastMode of [true, false, undefined]) {
    const catalog = applyModelDefault('claude', [
      m('default', 'Default', [], { supportsFastMode: !supportsFastMode }),
      m('opus', 'Opus', [], { supportsFastMode }),
    ], { model: 'opus' });
    assert.equal(catalog[0]?.resolvedId, 'opus');
    assert.equal(catalog[0]?.supportsFastMode, supportsFastMode);
  }
});
