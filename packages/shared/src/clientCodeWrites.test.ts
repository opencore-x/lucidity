import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { isVerifiedWorktreeText, restoreFrozenCodeSend, verifiedCodeRoutes, type VerifiedCodeWriteProvider } from './clientCodeWrites.js';
import { CodeRequestSchema } from './schemas/harness.js';
import { deliverFrozenCode, freezeCodeSend, type CodeSendRoute } from './verifiedCodeDelivery.js';

const digest = (body: string) => createHash('sha256').update(body).digest('hex');
const scope = { accountId: 'owner', computerId: 'computer', deviceId: 'peer', protocol: 1 };
const wire = CodeRequestSchema.parse({
  id: '01900000-0000-7000-8000-000000000001', workerId: '01900000-0000-7000-8000-000000000002',
  kind: 'code', repoId: 'repo', queue: true, stream: true, prompt: 'Saved text',
  imageOnly: false, images: [], files: [], videos: [], expectedConversationRevision: '0',
});
const frozen = freezeCodeSend(scope, wire, digest);
const unavailable = { state: 'unavailable' } as const;
const missing = { state: 'receipt', value: { state: 'missing', requestId: frozen.id, revision: frozen.revision } } as const;
const accepted = { state: 'receipt', value: { ...missing.value, state: 'accepted', requestDigest: frozen.digest } } as const;
const never = async () => assert.fail('the transport must not dispatch');

test('frozen input validates the stored scope shape and every wire binding', () => {
  assert.deepEqual(restoreFrozenCodeSend(JSON.parse(JSON.stringify(frozen)), wire, digest), frozen);
  for (const changes of [{ id: wire.workerId }, { revision: 'new' }, { digest: '0'.repeat(64) },
    { repoId: 'different' }, { workerId: wire.id }, { body: '{}' }, { scope: { ...scope, deviceId: '' } }])
    assert.equal(restoreFrozenCodeSend({ ...frozen, ...changes }, wire, digest), undefined);
  for (const changes of [{ mode: 'in-place' }, { resume: 'legacy' }, { provider: 'codex' },
    { prompt: '/status' }, { imageOnly: true }])
    assert.equal(isVerifiedWorktreeText(CodeRequestSchema.parse({ ...wire, ...changes })), false);
});

test('route loss reconciles once on a separately authorized route', async () => {
  let started = false;
  const receipt: CodeSendRoute['receipt'] = async input => {
    assert.deepEqual(input, frozen);
    return started ? accepted : missing;
  };
  const local: CodeSendRoute = { kind: 'same-host', receipt: never, send: async input => {
    assert.deepEqual(input, frozen);
    started = true;
    return unavailable;
  } };
  const lan: CodeSendRoute = { kind: 'lan', receipt, send: never };
  const provider: VerifiedCodeWriteProvider = { scope: () => scope, grant: kind => ({
    state: 'ready', scope, generation: kind, expiresAt: 200, route: kind === 'same-host' ? local : lan,
  }) };
  assert.deepEqual(await deliverFrozenCode(frozen, { recovering: false,
    current: () => frozen, save: async () => assert.equal(started, false),
    routes: verifiedCodeRoutes(provider, () => 100),
  }), accepted);
});

test('lease expiry, scope loss and transfer do not convert a reply into fallback', async () => {
  for (const change of ['expire', 'transfer', 'sign out'] as const) {
    let time = 100, generation = 'before', signedIn = true;
    const provider: VerifiedCodeWriteProvider = {
      scope: () => signedIn ? scope : undefined,
      grant(kind) {
        assert.equal(kind, 'same-host', 'a retired claim must not fall back');
        return { state: 'ready', scope, generation, expiresAt: 200, route: { kind, receipt: never,
          send: async () => {
            if (change === 'expire') time = 200;
            if (change === 'transfer') generation = 'after';
            if (change === 'sign out') signedIn = false;
            return unavailable;
          } } };
      },
    };
    const result = await deliverFrozenCode(frozen, { recovering: false,
      current: () => frozen, save: async () => {}, routes: verifiedCodeRoutes(provider, () => time),
    });
    assert.equal(result.state, 'review');
  }
});

for (const op of ['send', 'receipt'] as const) {
  for (const scenario of [
    { name: 'the grant expires', time: 200 },
    { name: 'the provider extends the expired grant', time: 200, extend: true },
    { name: 'the grant is still valid', time: 199 },
  ]) {
    test(`${op} becomes unavailable when ${scenario.name}`, async () => {
      let time = 100, lost = false;
      const fallbackCalls: string[] = [];
      const expiresAt = 200;
      const loseRoute = async () => {
        time = scenario.time;
        lost = true;
        if (scenario.extend) localGrant.expiresAt = 400;
        return unavailable;
      };
      const local: CodeSendRoute = {
        kind: 'same-host',
        send: op === 'send' ? loseRoute : never,
        receipt: op === 'receipt' ? loseRoute : never,
      };
      const localGrant = { state: 'ready' as const, scope, generation: 'local', expiresAt, route: local };
      const provider: VerifiedCodeWriteProvider = {
        scope: () => scope,
        grant(kind) {
          if (kind === 'same-host') return lost ? unavailable : localGrant;
          fallbackCalls.push(`grant ${kind}`);
          return {
            state: 'ready', scope, generation: kind, expiresAt: 300, route: {
              kind,
              async receipt() { fallbackCalls.push('receipt'); return missing; },
              async send() { fallbackCalls.push('send'); return accepted; },
            },
          };
        },
      };
      const result = await deliverFrozenCode(frozen, { recovering: op === 'receipt',
        current: () => frozen, save: async () => {}, routes: verifiedCodeRoutes(provider, () => time),
      });
      assert.equal(time, scenario.time);
      if (time < expiresAt) {
        assert.deepEqual(result, accepted);
        assert.deepEqual(fallbackCalls.filter(call => !call.startsWith('grant ')), ['receipt', 'send']);
      } else {
        assert.deepEqual(fallbackCalls, []);
        assert.equal(result.state, 'review');
      }
    });
  }
}

for (const op of ['send', 'receipt'] as const) {
  test(`an in-place controller change during ${op} stops delivery`, async () => {
    const calls: string[] = [];
    const local: CodeSendRoute = {
      kind: 'same-host',
      async receipt() {
        calls.push('receipt');
        grant.generation = 'second';
        return missing;
      },
      async send() {
        calls.push('send');
        grant.generation = 'second';
        return op === 'send' ? unavailable : accepted;
      },
    };
    const grant = { state: 'ready' as const, scope, generation: 'first', expiresAt: 300, route: local };
    const provider: VerifiedCodeWriteProvider = {
      scope: () => scope,
      grant(kind) {
        if (kind === 'same-host') return grant;
        calls.push(`grant ${kind}`);
        return { ...grant, route: { kind, receipt: async () => missing, send: async () => accepted } };
      },
    };
    const result = await deliverFrozenCode(frozen, { recovering: op === 'receipt',
      current: () => frozen, save: async () => {}, routes: verifiedCodeRoutes(provider, () => 100),
    });
    assert.deepEqual(calls, [op]);
    assert.equal(result.state, 'review');
  });
}

test('explicit denial forbids fallback and a missing receipt cannot cross a new controller grant', async () => {
  let generation = 'owner';
  const provider: VerifiedCodeWriteProvider = {
    scope: () => scope,
    grant: kind => ({
      state: 'ready', scope, generation, expiresAt: 200, route: { kind, receipt: async () => missing, send: never },
    }),
  };
  const route = verifiedCodeRoutes(provider, () => 100)[0]!;
  assert.deepEqual(await route.receipt(frozen), missing);
  generation = 'other';
  assert.equal((await route.send(frozen)).state, 'review');
  const result = await deliverFrozenCode(frozen, { recovering: false,
    current: () => frozen, save: async () => {},
    routes: verifiedCodeRoutes({ ...provider, grant: kind => {
      assert.equal(kind, 'same-host');
      return { state: 'denied', reason: 'No write authority' };
    } }, () => 100),
  });
  assert.deepEqual(result, { state: 'denied', reason: 'No write authority' });
});
