import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { upgradeRetention } from '../scripts/desktop-release/native-upgrade-retention.mjs';

const scope = { account: 'account', device: 'device', computer: 'computer', pairedAt: 'pairing' };
const original = 'Original disposable batch instructions.';

async function wait(check) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const result = await check();
    if (result) return result;
  }
  throw Error('Fixture observation did not settle');
}

function products(store, daemon, options = {}) {
  const requests = [];
  let tasks = false, opened = false, selected = false, controlled = !options.readOnly;
  let activeElement;
  class HTMLInputElement {
    get value() { return store.draft; }
    focus() { activeElement = this; }
    select() { selected = true; }
  }
  const input = new HTMLInputElement();
  const document = {
    get activeElement() { return activeElement; },
    querySelectorAll: selector => selector === '.mode-switcher button' ? [{
      textContent: 'Tasks', getClientRects: () => [1], getAttribute: () => String(tasks),
      click: () => { tasks = true; requests.push('tasks mode'); },
    }] : [],
    querySelector(selector) {
      if (!tasks) return undefined;
      if (selector.endsWith(' .tasks-new-task')) return {
        getAttribute: () => String(opened),
        click: () => { opened = true; requests.push('new draft'); },
      };
      if (selector.endsWith('input[aria-label="New task"]') && opened) return input;
    },
  };
  const app = {
    async evaluate(fn, method, args, clear) {
      if (method === 'connection') return {
        auth: 'signed-in', account: { id: scope.account }, device: { id: scope.device },
        localComputerId: options.computer ?? scope.computer, connected: true, workReady: true,
        presence: { computer: { id: options.computer ?? scope.computer, pairedAt: scope.pairedAt },
          daemonConnected: true, readOnly: !controlled, runtime: { managedUpdates: 1, appVersion: daemon } },
      };
      if (method === 'takeControl') {
        requests.push('take control');
        controlled = true;
        return;
      }
      if (method === 'computerSettings') return { computerId: scope.computer, config: { batchInstructions: store.instructions } };
      if (method === 'saveComputerSettings') {
        assert(controlled);
        assert.equal(args.computerId, scope.computer);
        assert.equal(args.restart, false);
        assert.deepEqual(Object.keys(args.patch), ['batchInstructions']);
        assert.equal(args.expected.batchInstructions, store.instructions);
        requests.push('save settings');
        store.instructions = args.patch.batchInstructions;
        if (options.loseFirstReply && requests.filter(call => call === 'save settings').length === 1) throw Error('Lost save reply');
        return { computerId: scope.computer, config: { batchInstructions: store.instructions } };
      }
      return runInNewContext('(' + fn + ')(...args)', { document, HTMLInputElement, args: [method, args, clear] });
    },
    async insertText(text) {
      assert.equal(document.activeElement, input);
      requests.push('type unsent task');
      store.draft = text;
    },
    async eraseSelection() {
      assert.equal(document.activeElement, input);
      assert(selected);
      requests.push('erase unsent task');
      store.draft = '';
    },
  };
  return { app, requests };
}

test('retention reads persisted state in a reopened product and restores it without submitting', async () => {
  const retention = upgradeRetention({ wait });
  const store = { draft: '', instructions: original };
  const before = products(store, '0.19.0', { readOnly: true });
  await retention.prepare(before.app, { ...scope, daemon: '0.19.0' });
  assert.match(store.draft, /^Desktop upgrade retention [a-f0-9-]+$/);
  assert.equal(store.draft, store.instructions);
  assert.deepEqual(before.requests, ['tasks mode', 'new draft', 'take control', 'save settings', 'type unsent task']);
  const after = products(store, '0.21.0');
  await retention.verify(after.app, { ...scope, daemon: '0.21.0' });
  assert.deepEqual(after.requests, ['tasks mode', 'new draft']);
  await retention.cleanup(after.app, scope);
  assert.deepEqual(after.requests, ['tasks mode', 'new draft', 'erase unsent task', 'save settings']);
  assert.deepEqual(store, { draft: '', instructions: original });
});

test('reset data, a moved pairing or the old daemon fails verification without a repair write', async t => {
  for (const [label, change, options, daemon, expected] of [
    ['missing draft', { draft: '' }, {}, '0.21.0', /did not restore the unsent task draft/],
    ['reset settings', { instructions: original }, {}, '0.21.0', /did not restore the saved setting/],
    ['moved pairing', {}, { computer: 'foreign' }, '0.21.0', /same authenticated/],
    ['old daemon', {}, {}, '0.19.0', /same authenticated/],
  ]) await t.test(label, async () => {
    const retention = upgradeRetention({ wait });
    const store = { draft: '', instructions: original };
    await retention.prepare(products(store, '0.19.0').app, scope);
    Object.assign(store, change);
    const after = products(store, daemon, options);
    await assert.rejects(retention.verify(after.app, { ...scope, daemon: '0.21.0' }), expected);
    assert(!after.requests.some(call => call === 'type unsent task' || call === 'save settings'));
  });
});

test('cleanup restores a lost write response and refuses to overwrite foreign state', async t => {
  await t.test('lost settings acknowledgement', async () => {
    const retention = upgradeRetention({ wait });
    const store = { draft: '', instructions: original };
    const { app } = products(store, '0.19.0', { loseFirstReply: true });
    await assert.rejects(retention.prepare(app, scope), /Lost save reply/);
    assert.notEqual(store.instructions, original);
    await retention.cleanup(app, scope);
    assert.deepEqual(store, { draft: '', instructions: original });
  });
  await t.test('foreign task draft', async () => {
    const retention = upgradeRetention({ wait });
    const store = { draft: '', instructions: original };
    const { app } = products(store, '0.19.0');
    await retention.prepare(app, scope);
    store.draft = 'Unrelated draft';
    await assert.rejects(retention.cleanup(app, scope), /different task draft/);
    assert.deepEqual(store, { draft: 'Unrelated draft', instructions: original });
  });
  await t.test('foreign daemon setting', async () => {
    const retention = upgradeRetention({ wait });
    const store = { draft: '', instructions: original };
    const { app } = products(store, '0.19.0');
    await retention.prepare(app, scope);
    store.instructions = 'Unrelated settings change';
    await assert.rejects(retention.cleanup(app, scope), /another daemon settings change/);
    assert.deepEqual(store, { draft: '', instructions: 'Unrelated settings change' });
  });
});
