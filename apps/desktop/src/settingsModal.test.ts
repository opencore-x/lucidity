import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { AgentModelOption } from '@lucidity/shared';
import type { Workspace } from './protocol';

const codex: AgentModelOption[] = [
  { id: 'gpt-a', label: 'Codex A', isDefault: true, efforts: ['low', 'high'], defaultEffort: 'high' },
  { id: 'gpt-b', label: 'Codex B', efforts: ['low'], defaultEffort: 'low' },
  { id: 'gpt-c', label: 'Codex C', efforts: ['high'] },
];
const claude: AgentModelOption[] = [
  { id: 'opus', label: 'Opus', isDefault: true, efforts: ['high'], defaultEffort: 'high' },
  { id: 'sonnet', label: 'Sonnet', efforts: ['low', 'high'] },
];
test('settings load full catalogs automatically and isolate agent changes, retries and saved choices', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as any).document = { activeElement: null };
  (globalThis as any).HTMLElement = class {};
  const requests: { workspaceId: string; provider: string; resolve(models: AgentModelOption[]): void; reject(error: Error): void }[] = [];
  (globalThis as any).window = { lucidityCode: { request(method: string, input: { workspaceId: string; provider: string }) {
    assert.equal(method, 'providerModels');
    return new Promise((resolve, reject) => requests.push({ ...input, resolve, reject }));
  } } };
  const { SettingsModal } = await import('../renderer/SettingsModal');
  const workspace = { id: 'one', provider: 'codex', model: 'gpt-a', effort: 'high', permissionMode: 'auto', runCommand: 'npm run dev',
    writable: true, toolsAvailable: true, path: '/fixture' } as Workspace;
  const saved: any[] = [];
  let renderer!: ReactTestRenderer;
  const props = { workspace, onClose() {}, onSave: async (values: unknown) => { saved.push(values); } };
  const field = (name: string) => {
    const label = renderer.root.findAllByType('label').find(label => label.children.includes(name))!;
    return label.props.htmlFor ? renderer.root.findByProps({ id: label.props.htmlFor }) : label.findByType('select');
  };
  const effort = () => renderer.root.findByProps({ type: 'range' });
  const choices = () => field('Model').findAllByType('option').map(option => option.props.value);
  const save = () => renderer.root.findAllByType('button').find(button => button.props.className === 'primary-button')!;
  const refresh = () => renderer.root.findByProps({ 'aria-label': 'Reload models' });
  const change = async (name: string, value: string) => { await act(async () => { field(name).props.onChange({ target: { value } }); }); };
  try {
    await act(async () => { renderer = create(createElement(SettingsModal, props)); });
    assert.deepEqual(requests.map(({ workspaceId, provider }) => ({ workspaceId, provider })), [{ workspaceId: 'one', provider: 'codex' }]);
    assert.equal(save().props.disabled, true);
    await change('Agent', 'claude');
    assert.deepEqual(choices(), ['default'], 'the old agent catalog clears immediately');
    assert.equal(requests[1].provider, 'claude');
    await act(async () => { requests[1].resolve(claude); });
    assert.deepEqual(choices(), ['default', 'opus', 'sonnet']);
    assert.equal(field('Model').props.value, 'default');
    assert.equal(effort().props['aria-valuetext'], 'Automatic');
    await act(async () => { requests[0].resolve(codex); });
    assert.deepEqual(choices(), ['default', 'opus', 'sonnet'], 'a late Codex response cannot populate Claude');
    assert.equal(field('Model').props.value, 'default');

    await change('Model', 'sonnet');
    await act(async () => { effort().props.onChange({ target: { value: '1' } }); });
    await change('Agent', 'codex');
    await act(async () => { requests[2].resolve(codex); });
    assert.deepEqual(choices(), ['default', 'gpt-a', 'gpt-b', 'gpt-c'], 'selected text never filters the catalog to one model');
    assert.equal(field('Model').props.value, 'gpt-a', 'returning restores the previous agent selection');
    await change('Model', 'gpt-b');
    assert.equal(effort().props['aria-valuetext'], 'Automatic', 'unsupported effort is reset when changing models');
    assert.equal(effort().props.max, 1, 'the slider exposes only Automatic and Low for this model');
    await change('Agent', 'claude');
    await act(async () => { requests[3].resolve(claude); });
    assert.equal(field('Model').props.value, 'sonnet');
    assert.equal(effort().props['aria-valuetext'], 'Low');
    assert.equal(save().props.disabled, false);
    await act(async () => { renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }); });
    assert.deepEqual(saved[0], { provider: 'claude', model: 'sonnet', effort: 'low', permissionMode: 'auto', runCommand: 'npm run dev' });
    assert.equal(field('Agent').props.disabled, true, 'the submitted agent cannot change while saving');
    await act(async () => { renderer.unmount(); renderer = create(createElement(SettingsModal, props)); });

    // Switch away and back while both earlier requests are still in flight.
    await change('Agent', 'claude');
    await change('Agent', 'codex');
    await act(async () => { requests[6].resolve(codex); });
    await change('Model', 'gpt-b');
    await act(async () => { requests[4].resolve([codex[0]]); requests[5].reject(Error('Old Claude failure')); });
    assert.deepEqual(choices(), ['default', 'gpt-a', 'gpt-b', 'gpt-c']);
    assert.equal(field('Model').props.value, 'gpt-b');
    assert.equal(renderer.root.findAllByProps({ role: 'alert' }).length, 0, 'stale errors are discarded too');

    await act(async () => { refresh().props.onClick(); });
    assert.equal(save().props.disabled, true);
    assert.equal((requests[7] as { refresh?: boolean }).refresh, true);
    await act(async () => { requests[7].reject(Error('Provider offline')); });
    assert.equal(save().props.disabled, true);
    assert.match(renderer.root.findByProps({ role: 'alert' }).children.join(''), /Provider offline/);
    await act(async () => { refresh().props.onClick(); });
    await act(async () => { requests[8].resolve([]); });
    assert.match(renderer.root.findByProps({ role: 'alert' }).children.join(''), /No models/);
    assert.equal(save().props.disabled, true);
    await act(async () => { refresh().props.onClick(); });
    await act(async () => { requests[9].resolve(codex); });
    assert.equal(field('Model').props.value, 'gpt-b', 'refresh preserves the user selection');
    assert.equal(save().props.disabled, false);

    await act(async () => { renderer.unmount(); renderer = create(createElement(SettingsModal, { ...props, workspace: { ...workspace, id: 'two', model: 'custom-model' } })); });
    assert.equal(requests[10].workspaceId, 'two');
    await act(async () => { requests[10].resolve(codex); });
    assert.equal(field('Model').props.value, 'custom-model', 'saved model IDs absent from discovery are retained');
    assert.deepEqual(choices(), ['default', 'custom-model', 'gpt-a', 'gpt-b', 'gpt-c']);
    assert.equal(save().props.disabled, true, 'an unavailable saved model cannot be submitted');
    assert.match(renderer.root.findByProps({ role: 'alert' }).children.join(''), /unavailable/);
    await change('Model', 'default');
    assert.equal(save().props.disabled, false);
    await act(async () => { renderer.root.findByType('form').props.onSubmit({ preventDefault() {} }); });
    assert.equal(saved.at(-1).model, 'default', 'automatic stays automatic when saved');
    await act(async () => { refresh().props.onClick(); });
    await act(async () => { renderer.unmount(); requests[11].reject(Error('Reply after close')); });
  } finally {
    await act(async () => renderer?.unmount());
    delete (globalThis as any).window; delete (globalThis as any).document; delete (globalThis as any).HTMLElement;
  }
});
