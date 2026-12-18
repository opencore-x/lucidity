import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ComputerFeaturesSchema,
  ComputerHelloSchema,
  computerAvailability,
  sessionProvider,
  sessionPreferences,
  type ComputerPresence,
} from './computer.js';
const now = '2026-09-10T12:00:00.000Z';
const ready: ComputerPresence = {
  type: 'presence',
  daemonConnected: true,
  computer: { id: 'c1', name: 'Desk', pairedAt: now, lastSeenAt: now },
  runtime: {
    protocol: 1,
    features: ['ask', 'code', 'models', 'getConfig'],
    permissions: ['coding'],
    defaults: { chat: 'claude', code: 'codex' },
    providers: {
      claude: { auth: 'authenticated', allowance: 'unknown' },
      codex: { auth: 'authenticated', allowance: 'available' },
    },
  },
};

test('profile-scoped execution is not blocked by another account’s provider-wide health', () => {
  const presence: ComputerPresence = { ...ready, runtime: { ...ready.runtime!, providers: {
    ...ready.runtime!.providers, codex: { auth: 'login_required', allowance: 'exhausted', accountScoped: true },
  } } };
  assert.equal(computerAvailability(presence, 'online', 'code', 'codex').canSend, true);
  assert.equal(computerAvailability({ ...presence, readOnly: true }, 'online', 'code', 'codex').canSend, false);
  assert.equal(computerAvailability(presence, 'offline', 'code', 'codex').canSend, false);
});

test('local speech needs its own capability but does not need a chat provider subscription', () => {
  assert.equal(
    computerAvailability(ready, 'online', 'transcribe').state,
    'update',
  );
  const local: ComputerPresence = {
    ...ready,
    runtime: {
      ...ready.runtime!,
      features: ['transcribe'],
      permissions: [],
      providers: {
        claude: { auth: 'login_required', allowance: 'unknown' },
        codex: { auth: 'login_required', allowance: 'unknown' },
      },
    },
  };
  assert.equal(
    computerAvailability(local, 'online', 'transcribe').canSend,
    true,
  );
  assert.equal(
    computerAvailability({ ...local, readOnly: true }, 'online', 'transcribe')
      .state,
    'other_device',
  );
});
test('unpaired, unknown, offline and phone network are distinct', () => {
  assert.equal(computerAvailability(null, 'online').state, 'checking');
  assert.equal(
    computerAvailability({ type: 'presence', daemonConnected: false }, 'online')
      .state,
    'checking',
  );
  assert.equal(
    computerAvailability(
      { type: 'presence', daemonConnected: false, computer: null },
      'online',
    ).state,
    'never_paired',
  );
  const asleep = computerAvailability(
    { ...ready, daemonConnected: false },
    'online',
  );
  assert.equal(asleep.state, 'offline');
  assert.match(asleep.title, /Desk/);
  assert.match(asleep.detail, /2026-09-10/);
  assert.equal(computerAvailability(ready, 'offline').state, 'network');
});
test('features gate independently, including permissions and old protocol', () => {
  assert.equal(computerAvailability(ready, 'online', 'ask').canSend, true);
  assert.match(computerAvailability(ready, 'online', 'ask').detail, /unknown/);
  assert.equal(
    computerAvailability(ready, 'online', 'clone').state,
    'update',
  );
  assert.equal(
    computerAvailability({ ...ready, runtime: null }, 'online').state,
    'update',
  );
  assert.equal(
    computerAvailability(
      { ...ready, runtime: { ...ready.runtime!, protocol: 2 } },
      'online',
    ).state,
    'update',
  );
  assert.equal(
    computerAvailability(
      { ...ready, runtime: { ...ready.runtime!, permissions: [] } },
      'online',
      'code',
    ).state,
    'permission',
  );
  assert.equal(
    computerAvailability(
      { ...ready, runtime: { ...ready.runtime!, permissions: [] } },
      'online',
      'ask',
    ).canSend,
    true,
  );
});
test('provider health does not change provider affinity or prevent config/model repair', () => {
  for (const health of [
    { auth: 'unknown', allowance: 'unknown' },
    { auth: 'checking', allowance: 'unknown' },
    { auth: 'login_required', allowance: 'unknown', problem: 'login' },
    { auth: 'authenticated', allowance: 'exhausted', problem: 'allowance' },
  ] as const) {
    const presence: ComputerPresence = {
      ...ready,
      runtime: {
        ...ready.runtime!,
        providers: { ...ready.runtime!.providers, claude: health },
      },
    };
    assert.equal(
      computerAvailability(presence, 'online', 'ask').state,
      'provider',
    );
    assert.equal(
      computerAvailability(presence, 'online', 'ask', 'codex').canSend,
      true,
    );
    assert.equal(
      computerAvailability(presence, 'online', 'getConfig').canSend,
      true,
    );
    assert.equal(
      computerAvailability(presence, 'online', 'models').canSend,
      true,
    );
  }
});
test('feature lists preserve unknown names and order while bounding raw input before deduplication', () => {
  const future = Array.from({ length: 512 }, (_, i) => `future-${i}`);
  assert.deepEqual(ComputerFeaturesSchema.parse([...future, 'ask', 'ask', 'code']), [...future, 'ask', 'code']);
  assert.deepEqual(ComputerFeaturesSchema.parse([]), []);
  assert.deepEqual(ComputerFeaturesSchema.parse(['a'.repeat(80)]), ['a'.repeat(80)]);
  for (const invalid of [null, 'ask', [''], [' '], [42], ['a'.repeat(81)], Array(256).fill('a'.repeat(80))]) {
    assert.equal(ComputerFeaturesSchema.safeParse(invalid).success, false);
  }
});

test('hello is bounded and strips unknown metadata rather than storing it', () => {
  const hello = {
    type: 'computer_hello',
    id: 'c1',
    name: 'Desk',
    runtime: ready.runtime,
    secret: 'not stored',
  };
  assert.ok(ComputerHelloSchema.safeParse(hello).success);
  assert.equal('secret' in ComputerHelloSchema.parse(hello), false);
  assert.equal(
    ComputerHelloSchema.safeParse({ ...hello, name: 'a'.repeat(121) }).success,
    false,
  );
});

test('observers can recover output and inspect settings but cannot control work', () => {
  const observer = { ...ready, readOnly: true };
  assert.equal(computerAvailability(observer, 'online', 'ask').canSend, false);
  // Switching devices has its own recovery action, separate from workspace permissions.
  assert.equal(
    computerAvailability(observer, 'online', 'ask').state,
    'other_device',
  );
  assert.equal(
    computerAvailability(observer, 'online', 'getConfig').canSend,
    true,
  );
  assert.equal(
    computerAvailability(observer, 'online', 'models').canSend,
    true,
  );
  assert.match(
    computerAvailability(observer, 'online', 'permission').detail,
    /Use on this device/,
  );
});
test('legacy and encoded session provider affinity survive changed defaults', () => {
  assert.equal(sessionProvider('legacy-session'), 'claude');
  const encoded = Buffer.from(
    JSON.stringify({ provider: 'codex', sessionId: 'thread-1' }),
  ).toString('base64url');
  assert.equal(sessionProvider(`lucidity-session:${encoded}`), 'codex');
  assert.equal(sessionProvider(), undefined);
  assert.equal(sessionProvider('lucidity-session:broken!'), undefined);
});

test('session preferences expose saved model choices without accepting malformed fields', () => {
  const encode = (value: unknown) => 'lucidity-session:' + Buffer.from(JSON.stringify(value)).toString('base64url');
  assert.deepEqual(sessionPreferences(encode({ provider: 'codex', id: 'thread', model: 'gpt-5.4', effort: 'high' })), {
    provider: 'codex', model: 'gpt-5.4', effort: 'high',
  });
  assert.deepEqual(sessionPreferences(encode({ provider: 'claude', model: 42, effort: null })), {
    provider: 'claude', model: undefined, effort: undefined,
  });
  assert.deepEqual(sessionPreferences('legacy'), { provider: 'claude' });
  assert.equal(sessionPreferences(encode({ provider: 'unknown' })), undefined);
  assert.equal(sessionPreferences('lucidity-session:invalid!'), undefined);
});

test('updated computers allow inference when the alternate provider is ready', () => {
  for (const selected of ['claude', 'codex'] as const) {
    const other = selected === 'claude' ? 'codex' : 'claude';
    const presence: ComputerPresence = { ...ready, runtime: { ...ready.runtime!,
      features: [...ready.runtime!.features, 'provider-fallback'],
      providers: { ...ready.runtime!.providers, [selected]: { auth: 'login_required', allowance: 'unknown' } },
    } };
    assert.equal(computerAvailability(presence, 'online', 'ask', selected).canSend, true);
    assert.equal(computerAvailability({ ...presence, readOnly: true }, 'online', 'ask', selected).canSend, false);
    assert.equal(computerAvailability(presence, 'offline', 'ask', selected).canSend, false);
    presence.runtime!.providers[other] = { auth: 'authenticated', allowance: 'exhausted' };
    assert.equal(computerAvailability(presence, 'online', 'ask', selected).canSend, false);
  }
});

test('the daemon can select a loadout for new turns while pinned providers still check sign-in', () => {
  const presence: ComputerPresence = { ...ready, runtime: {
    ...ready.runtime!, features: [...ready.runtime!.features, 'provider-fallback', 'model-loadouts'],
    providers: { ...ready.runtime!.providers, claude: { auth: 'login_required' } },
  } };
  assert.equal(computerAvailability(presence, 'online', 'ask').canSend, true);
  assert.equal(computerAvailability(presence, 'online', 'ask', 'claude').canSend, false);
  assert.equal(computerAvailability(presence, 'online', 'ask', 'codex').canSend, true);
});
