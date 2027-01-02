import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { waitForDevTools } from '../scripts/desktop-release/rehearsal/page.mjs';
import { approval, approve, credentials, desktopPairing, paired, redeem, requestLink, run } from '../scripts/desktop-release/rehearsal/flow.mjs';

const user = 'user_fixture', account = 'aaaaaaaa-abcd-abcd-abcd-123456789abc';
const code = '1234567890ABCDEF12345678';
const ticket = 'fixture.' + Buffer.from(JSON.stringify({ sub: user })).toString('base64url') + '.fixture';

test('ordinary launch has no ticket and only a reviewed dev dispatch can request the protected job', () => {
  const workflow = readFileSync(new URL('workflows/desktop-mac-rehearsal.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const [launch, pair] = workflow.split('\n  pair:\n');
  for (const job of [launch, pair])
    assert.match(job, /uses: actions\/setup-node@[a-f0-9]{40}\n        with:\n          node-version: 22\n          package-manager-cache: false/);
  for (const job of [launch, pair])
    assert.match(job, /install-windows\.ps1\n        timeout-minutes: 8/);
  assert.doesNotMatch(workflow, /write|upload-artifact|pull_request_target|id-token/);
  assert.match(launch, /github.event_name == 'pull_request'/);
  assert.doesNotMatch(launch, /secrets\.|environment:|desktop\.mjs pair/);
  assert.match(pair, /github.event_name == 'workflow_dispatch' && github.ref == 'refs\/heads\/dev' && github.sha == inputs.revision/);
  assert.match(pair, /environment: desktop-mac-rehearsal/);
  assert.deepEqual([...pair.matchAll(/secrets\.(\w+)/g)].map(m => m[1]), ['DESKTOP_REHEARSAL_TICKET']);
  const targets = [['darwin-arm64', 'macos-26'], ['darwin-x64', 'macos-26-intel'], ['win32-x64', 'windows-latest']];
  for (const [target, runner] of targets) {
    assert.match(launch, new RegExp(`target: ${target}\\s+runner: ${runner}$`, 'm'));
    assert.match(pair, new RegExp(`inputs\\.target == '${target}'`));
  }
  assert.match(pair, /runs-on: \$\{\{ inputs\.target == 'win32-x64' && 'windows-latest' \|\| inputs\.target == 'darwin-x64' && 'macos-26-intel' \|\| 'macos-26' \}\}/);
});

test('short-lived ticket and two independent account identifiers are required', () => {
  const input = { ticket, userId: user, issuedAt: 100, expiresAt: 700 };
  const env = { CLERK_TICKET: JSON.stringify(input), EXPECTED_CLERK_USER: user, EXPECTED_ACCOUNT: account };
  assert.deepEqual(credentials(env, 101), { user, account, ticket, expiresAt: 700 });
  for (const now of [99, 700]) assert.throws(() => credentials(env, now));
  for (const key of Object.keys(env)) assert.throws(() => credentials({ ...env, [key]: '' }, 101));
  for (const override of [{ expiresAt: 701 }, { issuedAt: undefined }, { userId: 'user_other' }, { ticket: 'bad' }]) {
    assert.throws(() => credentials({ ...env, CLERK_TICKET: JSON.stringify({ ...input, ...override }) }, 101));
  }
  assert.throws(() => credentials({ ...env, CLERK_TICKET: ticket }, 101));
  assert.equal(requestLink(code), approval + '#code=' + code + '&from=desktop');
  assert.throws(() => requestLink(code + '&computer=extra'));
});

test('browser refuses a foreign origin, another account or a stale or ambiguous code', async () => {
  let clicks = 0;
  const context = {
    location: new URL(approval), window: {}, Clerk: { session: { status: 'active', user: { id: user } } },
    document: {
      querySelector: () => ({ click: () => clicks++ }),
      querySelectorAll: () => [{ textContent: code.match(/.{4}/g).join(' ') }],
    },
  };
  const inspect = runInNewContext('(' + approve + ')', context);
  assert.equal(inspect(user, code, approval), true);
  assert.equal(inspect('user_other', code, approval), false);
  assert.equal(inspect(user, '0'.repeat(24), approval), false);
  context.location = new URL('https://example.com/connect-computer');
  assert.equal(inspect(user, code, approval), false);
  assert.equal(await runInNewContext('(' + redeem + ')', context)('fixture', approval), false);
  context.location = new URL(approval);
  context.document.querySelectorAll = () => [{ textContent: code }, { textContent: code }];
  assert.equal(inspect(user, code, approval), false);
  assert.equal(clicks, 1);
});

const connected = {
  auth: 'signed-in', account: { id: account }, connected: true, workReady: true, localComputerId: 'local',
  presence: { computer: { id: 'local', pairedAt: 'time' }, daemonConnected: true,
    runtime: { managedUpdates: 1, appVersion: '0.19.0' } },
};

test('requires the right signed-in account, compatible managed runtime and matching local computer', () => {
  assert(paired(connected, account));
  assert(!paired(connected, 'other'));
  for (const override of [{ localComputerId: undefined }, { localComputerId: 'remote' }, { workReady: false }, { auth: 'waiting' },
    { presence: { ...connected.presence, runtime: { appVersion: '0.19.0' } } },
    { presence: { ...connected.presence, daemonConnected: false } }])
    assert(!paired({ ...connected, ...override }, account));
});

test('exercise the driver with in-memory pages, including failure diagnostics and signed-out PR isolation', async () => {
  const modes = ['launch', 'pair', 'failure', 'registration-timeout', 'registration-local-missing',
    'registration-and-cleanup-failure', 'cleanup-failure'];
  for (const mode of modes) {
    const calls = [];
    const diagnostics = [];
    const views = [{ auth: 'signed-out' }, { approvalCode: code }, { approvalCode: code },
      { ...connected, presence: { computer: null } }, connected, connected];
    const registrationFails = mode.startsWith('registration');
    const cleanupFails = mode.endsWith('cleanup-failure');
    const localMissing = mode === 'registration-local-missing';
    const privateValue = 'fixture-private-data';
    if (mode === 'registration-timeout') views[4] = { ...connected, presence: { ...connected.presence,
      runtime: { ...connected.presence.runtime, appVersion: privateValue } } };
    if (localMissing) views[4] = { ...connected, localComputerId: undefined,
      presence: { ...connected.presence, daemonConnected: false } };
    if (mode === 'registration-and-cleanup-failure') views[4] = { ...connected, localComputerId: privateValue };
    const app = { evaluate: async (fn, method, input) => {
      if (method === 'connection') return views.shift();
      if (method === 'computerSetupInfo') return { verifiedLocal: true, computerId: 'local',
        status: cleanupFails ? privateValue : 'failed',
        message: localMissing ? 'Lucidity couldn’t start its background service. Try again.' : privateValue };
      if (method === 'daemonSetupState') return { available: true, running: false, message: privateValue };
      if (method === 'disconnectComputer') {
        assert.deepEqual(input, { expectedComputerId: 'local', expectedPairedAt: 'time' });
        calls.push('disconnect');
        return { status: 'disconnected' };
      }
      if (method === 'signOut') {
        calls.push('revoke');
        if (cleanupFails) throw Error(privateValue);
        return { auth: 'signed-out' };
      }
      if (input === 'Use this computer' && mode === 'failure') {
        views.shift();
        throw Error('lost response');
      }
      return true;
    } };
    const browser = { navigate: async url => calls.push(url), evaluate: async fn => {
      if (fn === approve || fn === redeem) calls.push(fn.name);
      if (String(fn).includes('Clerk.signOut')) calls.push('logout');
      return true;
    } };
    const result = run(app, browser, mode === 'launch' ? undefined : { user, account, ticket: 'fixture', expiresAt: Math.floor(Date.now() / 1000) + 600 }, () => {}, {
      report: (phase, status) => diagnostics.push([phase, status]), registrationTimeoutMs: 0,
    });
    if (mode === 'failure') await assert.rejects(result, /lost response/);
    else if (registrationFails) await assert.rejects(result, /^Error: Timed out$/);
    else if (cleanupFails) await assert.rejects(result, /^Error: fixture-private-data$/);
    else await result;
    assert.deepEqual(calls, mode === 'launch' ? [approval] :
      [requestLink(code), 'redeem', 'approve', 'disconnect', 'revoke', 'logout']);
    if (mode !== 'launch') {
      const [name, seconds] = diagnostics.shift();
      assert.equal(name, 'ticket-seconds-remaining');
      assert(Number.isInteger(seconds) && seconds >= 0 && seconds <= 600);
    }
    const expected = [];
    if (registrationFails) {
      const registration = {
        'registration-timeout': 'runtime-version-mismatch',
        'registration-local-missing': 'local-computer-missing',
        'registration-and-cleanup-failure': 'local-computer-mismatch',
      };
      expected.push(['registration', registration[mode]], ['daemon-connection', localMissing ? 'offline' : 'online'],
        ['computer-setup', cleanupFails ? 'unknown' : 'failed'],
        ['computer-setup-reason', localMissing ? 'background-start-failed' : 'unknown'],
        ['saved-local-identity', 'verified'], ['daemon-setup', 'idle']);
    }
    if (mode !== 'launch') expected.push(['account-cleanup', cleanupFails ? 'failed' : 'verified']);
    assert.deepEqual(diagnostics, expected);
  }
});

test('rehearsal bounds browser startup and clears listeners on timeout, close or error', async () => {
  const socket = { readyState: WebSocket.CONNECTING };
  await assert.rejects(waitForDevTools(socket, undefined, 5), /connection timed out/);
  for (const event of ['onclose', 'onerror']) {
    const result = waitForDevTools(socket);
    socket[event]({ reason: 'private data' });
    await assert.rejects(result, { message: 'Browser disconnected' });
    assert.equal(socket[event], null);
  }
  const open = waitForDevTools(socket);
  socket.readyState = WebSocket.OPEN;
  socket.onopen();
  await open;
  assert.equal(socket.onopen, null);
});

test('browser operations match the request and fail immediately and privately on disconnect or bad replies', async () => {
  const command = { id: 3, method: 'Runtime.evaluate' };
  const socket = { readyState: WebSocket.OPEN, send: data => assert.deepEqual(JSON.parse(data), command) };
  const response = waitForDevTools(socket, command);
  socket.onmessage({ data: '{"id":2,"error":{}}' });
  socket.onmessage({ data: '{"id":3,"result":{"value":7}}' });
  assert.deepEqual(await response, { value: 7 });
  assert.equal(socket.onmessage, null);
  for (const [data, message] of [['private data', 'Invalid browser response'],
    ['{"id":3,"error":"private data"}', 'Browser operation failed']]) {
    const result = waitForDevTools(socket, command);
    socket.onmessage({ data });
    await assert.rejects(result, { message });
  }
  await assert.rejects(waitForDevTools(socket, command, 5), /command timed out/);
  const closed = waitForDevTools(socket, command);
  socket.onclose();
  await assert.rejects(closed, /disconnected/);
  socket.readyState = WebSocket.CLOSED;
  await assert.rejects(waitForDevTools(socket, command), /disconnected/);
});

test('a ticket expiring during installation or browser navigation never reaches Clerk', async () => {
  for (const expiredAtLaunch of [true, false]) {
    const identity = { user, account, ticket, expiresAt: expiredAtLaunch ? 1 : Math.floor(Date.now() / 1000) + 60 };
    const stages = [], calls = [];
    const browser = {
      async navigate() { identity.expiresAt = 1; },
      async evaluate(fn) { if (fn === redeem) calls.push('redeem'); return true; },
    };
    const app = { async evaluate(fn, method, input) {
      if (method === 'connection') return { auth: 'signed-out', approvalCode: code };
      if (input === 'Sign in') calls.push('sign-in');
      return true;
    } };
    const pairing = desktopPairing(browser, identity, stage => stages.push(stage));
    await assert.rejects(pairing.connect(app), /Expired sign-in ticket/);
    assert.match(stages.at(-1), /ticket expired/);
    assert.deepEqual(calls, expiredAtLaunch ? [] : ['sign-in']);
  }
});
