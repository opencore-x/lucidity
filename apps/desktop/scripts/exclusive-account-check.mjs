import assert from 'node:assert/strict';

/** A paired computer with an organization lock and a different default provider. */
export async function checkExclusiveAccount({ workbench, connection, call, evaluate, until, captureRestore, click, key, checkAlignment, bridge }) {
  const { presence } = connection.view;
  const health = { auth: 'authenticated', allowance: 'unknown' };
  presence.runtime = { protocol: 1, features: ['provider-accounts', 'code', 'models', 'steer'], permissions: ['coding'],
    defaults: { chat: 'claude', code: 'claude' }, providers: { claude: health, codex: health } };
  const request = connection.client.request;
  const work = { provider: 'codex', id: '01900000-0000-7000-8000-000000000012', status: 'signed-in', label: 'Work', source: 'managed' };
  const accounts = { revision: 1, exclusiveSupported: true, accounts: [work], logins: [],
    routing: { defaults: { claude: 'current', codex: 'current' }, rules: [
      { provider: 'codex', accountId: work.id, scope: 'organization', target: 'github.com/example-owner', exclusive: true },
    ] } };
  const response = () => ({ kind: 'provider-accounts', accounts: structuredClone(accounts) });
  let pending;
  connection.client.request = input => input.kind === 'provider-accounts' ? pending ?? response() : request(input);
  bridge(async ({ computerId, command }) => {
    assert.equal(computerId, presence.computer.id);
    if (command.action === 'list') return accounts;
    assert.deepEqual(command, { action: 'check', provider: 'codex', accountId: work.id });
    work.status = 'signed-in';
    workbench.invalidateModelCatalogs();
    return accounts;
  });
  const pin = "document.querySelector('.exclusive-pin')?.textContent";
  const disabled = "document.querySelector('.send-button').disabled";
  const warning = "document.querySelector('.exclusive-warning')?.textContent";
  const workspaceId = workbench.snapshot.activeId;
  const draft = 'Review the navigation changes.';
  const blocked = async () => {
    for (const method of ['send', 'steer', 'setQueuePaused']) {
      await assert.rejects(workbench.call(method, { workspaceId, text: draft, paused: false, queueIfUnavailable: true }), /required account/);
    }
    await evaluate("document.querySelector('.composer-editor').focus()");
    await key('Enter', 'Enter', 13);
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', modifiers: 4, windowsVirtualKeyCode: 13 });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', modifiers: 4, windowsVirtualKeyCode: 13 });
    assert.equal(await evaluate("document.querySelector('.composer-editor').textContent"), draft);
    assert.equal(await evaluate(disabled), true);
  };
  workbench.reconcile();
  await until(() => evaluate(`${pin} === 'Using Work · Codex'`));
  assert.equal(await evaluate("document.querySelectorAll('.is-exclusive .workspace-row').length"), 2);
  assert.equal(await evaluate("!!document.querySelector('.is-exclusive .workspace-delegated')"), true);
  assert.equal(await evaluate("document.querySelectorAll('.is-exclusive').length"), 1);
  const main = workbench.snapshot.workspaces.find(w => w.id === workspaceId);
  assert.equal(main.provider, 'codex');
  assert.equal(main.canSend, true);
  await assert.rejects(workbench.call('steer', { workspaceId, text: draft, queueIfUnavailable: true }), /no running turn/);
  let dispatched;
  connection.client.send = payload => { dispatched = payload; throw Error('Fixture intercepted dispatch'); };
  await assert.rejects(workbench.call('send', { workspaceId, text: draft }), /Fixture intercepted dispatch/);
  assert.equal(dispatched.provider, 'codex');
  assert.equal(dispatched.handoff, undefined);
  delete connection.client.send;
  assert.equal(workbench.snapshot.workspaces.find(w => w.repoId !== main.repoId).exclusiveAccount.state, 'repository-unknown');
  await evaluate("document.querySelector('.composer-editor').focus()");
  await call('Input.insertText', { text: draft });
  await until(() => evaluate(`!${disabled}`));
  await captureRestore('exclusive-ready.png');
  await checkAlignment('exclusive');

  let release;
  const stale = response();
  pending = new Promise(resolve => { release = resolve; });
  workbench.invalidateModelCatalogs();
  assert.equal(workbench.snapshot.workspaces.find(w => w.id === workspaceId).canSend, false);
  work.status = 'sign-in-needed';
  pending = undefined;
  workbench.invalidateModelCatalogs();
  await until(() => evaluate(`${warning}?.includes('Work is signed out')`));
  release(stale);
  await blocked();
  await captureRestore('exclusive-signed-out.png');
  await click('.exclusive-warning button');
  await until(() => evaluate("document.querySelector('#settings-heading')?.textContent === 'AI accounts'"));
  await click('.settings-page .settings-back');
  await until(() => evaluate("!document.querySelector('.settings-page')"));
  await click('.is-exclusive .repository-toggle');
  await until(() => evaluate("!document.querySelector('.is-exclusive .workspace-row')"));
  assert.equal(await evaluate("document.querySelector('.repository-lock').textContent"), 'Work · Codex only');
  work.status = 'unknown';
  workbench.invalidateModelCatalogs();
  await until(() => evaluate(`${warning}?.includes('Couldn’t verify Work')`));
  await call('Emulation.setDeviceMetricsOverride', { width: 800, height: 700, deviceScaleFactor: 1, mobile: false });
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 400, y: 350 });
  await blocked();
  assert.ok(await evaluate(`['.exclusive-warning','.exclusive-pin','.send-button'].every(selector => {
    const el = document.querySelector(selector), rect = el.getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && el.scrollWidth <= el.clientWidth;
  })`));
  await captureRestore('exclusive-unverified.png');
  await click('.exclusive-warning button');
  await until(() => evaluate(`${pin} === 'Using Work · Codex' && !${disabled}`));
  assert.equal(await evaluate("document.querySelector('.composer-editor').textContent"), draft);
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  await click('.is-exclusive .repository-toggle');
  await evaluate("document.querySelector('.composer-editor').focus()");
  await call('Input.dispatchKeyEvent', { type: 'keyDown', commands: ['selectAll'] });
  await key('Backspace', 'Backspace', 8);
  accounts.routing.rules = [];
  workbench.invalidateModelCatalogs();
  await until(() => evaluate(`!${pin}`));
  presence.runtime.features = [];
  workbench.reconcile();
  delete presence.runtime;
  connection.client.request = request;
  bridge(undefined);
  console.log('PASS: exclusive Main and worker group, collapsed label, stale reads, blocked drafts, account check and recovery.');
}
