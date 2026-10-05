import test from 'node:test';
import assert from 'node:assert/strict';
import { computerAvailability, type ComputerPresence } from '@lucidity/shared';
import { friendlyPlanningError } from './day-plan-errors';

test('the actual provider refusal explains sign-in instead of hiding behind a generic planning error', () => {
  for (const provider of ['claude', 'codex'] as const) {
    const presence = { type: 'presence', daemonConnected: true, runtime: {
      protocol: 1, features: ['day-plan'], permissions: [], defaults: { chat: provider, code: provider },
      providers: { claude: { auth: 'login_required', allowance: 'unknown' }, codex: { auth: 'login_required', allowance: 'unknown' } },
    } } satisfies ComputerPresence;
    const availability = computerAvailability(presence, 'online', 'day-plan', provider);
    const message = friendlyPlanningError(`${availability.title}. ${availability.detail}`, true);
    assert.match(message, new RegExp(`^${provider === 'claude' ? 'Claude' : 'Codex'} needs sign-in`));
    assert.match(message, /tap Review again.*words are saved/);
    assert.doesNotMatch(message, /Couldn’t organise/);
  }
  assert.match(friendlyPlanningError('Failed to authenticate: OAuth session expired and could not be refreshed', true, 'claude'), /^Claude needs sign-in/);
  assert.match(friendlyPlanningError('OAuth session expired', true, 'codex'), /^Codex needs sign-in/);
  assert.match(friendlyPlanningError('Codex allowance used up. Check subscription limits.', true), /Codex has reached its usage limit/);
});

test('draft retention and service errors remain distinct from provider failures', () => {
  assert.match(friendlyPlanningError('Network request failed', true), /draft is kept on this phone/);
  assert.match(friendlyPlanningError('Network request failed', false), /last saved version/);
  assert.match(friendlyPlanningError('403 Forbidden', true), /planning service/);
  assert.equal(friendlyPlanningError('Add a title to each new task before saving.', true), 'Add a title to each new task before saving.');
});
