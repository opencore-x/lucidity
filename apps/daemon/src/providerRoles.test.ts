import { DEFAULT_MODEL_LOADOUTS } from '@lucidity/shared';
import test from 'node:test';
import assert from 'node:assert/strict';
import { providerRoles, type MovedJobs } from './providerRoles.js';

test('roles follow the chat and coding providers, and each automation chooses its own', () => {
  const roles = providerRoles(DEFAULT_MODEL_LOADOUTS, new Map());
  const provider = (id: string) => roles.find((role) => role.id === id)?.provider;
  assert.equal(provider('chat'), 'claude');
  assert.equal(provider('coding'), 'codex');
  assert.equal(provider('extraction'), 'claude');
  assert.equal(provider('automations'), null);
});

test('a moved job reports where it ran and why', () => {
  const moved: MovedJobs = new Map([
    ['extraction', { from: 'codex', to: 'claude', reason: 'allowance', at: '2026-11-02T00:00:00.000Z' }],
  ]);
  const roles = providerRoles(DEFAULT_MODEL_LOADOUTS, moved);
  assert.deepEqual(roles.find((role) => role.id === 'extraction'), {
    id: 'extraction',
    label: 'Journal extraction',
    provider: 'claude',
    fallback: { from: 'codex', reason: 'allowance', at: '2026-11-02T00:00:00.000Z' },
  });
  assert.equal(roles.find((role) => role.id === 'briefing')?.provider, 'codex');
});
