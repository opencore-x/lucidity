import assert from 'node:assert/strict';
import test from 'node:test';
import { initialAgentSettings, validateAgentSettings } from './agentSettings.js';
import type { AgentExecutionSettings, AgentModelOption } from '@lucidity/shared';

test('agent settings preserve automatic preferences while validating the current catalog', () => {
  const defaults: AgentExecutionSettings = { provider: 'codex', model: 'default', effort: 'auto',
    provenance: { provider: 'role-default', model: 'role-default', effort: 'role-default' } };
  const models: AgentModelOption[] = [{ id: 'recommended', label: 'Recommended', isDefault: true, efforts: ['low'] }];
  assert.equal(validateAgentSettings(defaults, models).model, 'default');
  assert.equal(initialAgentSettings({ provider: 'codex' }, defaults, models).model, 'default');
  assert.equal(initialAgentSettings({ provider: 'codex', model: 'recommended' }, defaults, models).model, 'recommended');
  assert.throws(() => validateAgentSettings({ ...defaults, model: 'removed' }, models), /unavailable/);
  assert.throws(() => validateAgentSettings({ ...defaults, effort: 'high' }, models), /effort/);
});
