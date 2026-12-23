import assert from 'node:assert/strict';

/** A paired computer with an organization lock and a different default provider. */
export async function checkExclusiveAccount({ workbench, connection, call, evaluate, until, captureRestore, click, hover, key, checkAlignment, bridge }) {
  const { presence } = connection.view;
  const health = { auth: 'authenticated', allowance: 'unknown' };
  presence.runtime = { protocol: 1, features: ['provider-accounts', 'code', 'models', 'steer', 'worktree-roles'], permissions: ['coding'],
    defaults: { chat: 'claude', code: 'claude' }, providers: { claude: health, codex: health } };
  const request = connection.client.request;
  const work = { provider: 'codex', id: '01900000-0000-7000-8000-000000000012', status: 'signed-in', label: 'Work', source: 'managed' };
  const accounts = { revision: 1, exclusiveSupported: true, accounts: [work], logins: [],
    routing: { defaults: { claude: 'current', codex: 'current' }, rules: [
      { provider: 'codex', accountId: work.id, scope: 'organization', target: 'github.com/example-owner', exclusive: true },
    ] } };
  const workspaceId = workbench.snapshot.activeId;
  const repoId = workbench.snapshot.workspaces.find(w => w.id === workspaceId).repoId;
  let mainState = 'exclusive', workerState = 'exclusive';
  let otherRouteKnown = false;
  const otherWorkspace = () => workbench.snapshot.workspaces.find(w => w.repoId !== repoId);
  const reads = [];
  const response = (scopes = []) => ({ kind: 'provider-accounts', accounts: { ...structuredClone(accounts),
    workspaceRoutes: scopes.map(scope => {
      if (scope.repoId !== repoId) return otherRouteKnown
        ? { ...scope, state: 'ordinary', revision: '0' }
        : { ...scope, state: 'unknown' };
      const state = scope.workerId ? workerState : mainState;
      return { ...scope, state, revision: '0', accountId: state === 'ordinary' ? undefined : work.id };
    }),
  } });
  let pending;
  connection.client.request = input => {
    if (input.kind === 'models' && input.provider === 'codex') return { kind: 'models', provider: 'codex',
      models: [{ id: 'gpt-6.3-astra', label: 'Astra 6.3', efforts: ['high'], defaultEffort: 'high', isDefault: true }] };
    if (input.kind !== 'provider-accounts') return request(input);
    const scopes = input.command.workspaces;
    assert.ok(scopes.length <= 32 && scopes.every(scope => Object.keys(scope).every(k => ['repoId', 'workerId'].includes(k))));
    reads.push(scopes);
    return pending ?? response(scopes);
  };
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
  await until(() => evaluate(`${pin} === 'Work'`));
  assert.equal(await evaluate("document.querySelectorAll('.is-exclusive .workspace-row').length"), 2);
  assert.equal(await evaluate("!!document.querySelector('.is-exclusive .workspace-delegated')"), true);
  assert.equal(await evaluate("document.querySelectorAll('.is-exclusive').length"), 1);
  const main = workbench.snapshot.workspaces.find(w => w.id === workspaceId);
  assert.equal(main.provider, 'codex');
  await until(() => evaluate("document.querySelector('.mode-button span')?.textContent === 'Codex · Astra 6.3'"));
  assert.equal(main.effort, 'auto');
  assert.equal(await evaluate("document.querySelector('.mode-button .model-effort').textContent"), main.effort);
  assert.match(await evaluate("document.querySelector('.mode-button').title"), /· auto(?: ·|$)/);
  assert.equal(await evaluate("document.querySelector('.mode-button').disabled"), false);
  assert.equal(main.canSend, true);
  await assert.rejects(workbench.call('steer', { workspaceId, text: draft, queueIfUnavailable: true }), /no running turn/);
  let dispatched;
  connection.client.send = payload => { dispatched = payload; throw Error('Fixture intercepted dispatch'); };
  await assert.rejects(workbench.call('send', { workspaceId, text: draft }), /Fixture intercepted dispatch/);
  assert.equal(dispatched.provider, 'codex');
  assert.equal(dispatched.handoff, undefined);
  delete connection.client.send;
  assert.equal(otherWorkspace().exclusiveAccount.state, 'repository-unknown');
  await evaluate("document.querySelector('.composer-editor').focus()");
  await call('Input.insertText', { text: draft });
  await until(() => evaluate(`!${disabled}`));
  await captureRestore('exclusive-ready.png');
  await checkExclusiveHeader({ call, evaluate, until, captureRestore, click, hover, key });
  await checkAlignment('exclusive');

  // The same repo may have a linked worktree with a different origin and pin.
  workerState = 'ordinary';
  mainState = 'conflict';
  work.status = 'sign-in-needed';
  // Settle the unrelated route before testing exact activation scopes. An
  // unknown route keeps retrying and shares the next batch with changed scopes.
  otherRouteKnown = true;
  workbench.invalidateModelCatalogs();
  await until(() => evaluate(`${warning}?.includes('Start a new conversation')`));
  assert.equal(otherWorkspace().exclusiveAccount, undefined, 'the unrelated route is verified before activation');
  assert.equal(await evaluate(pin), 'Work');
  assert.equal(await evaluate("document.querySelector('.exclusive-warning button').textContent"), 'New worktree');
  assert.equal(await evaluate("document.querySelector('.repository-lock').textContent"), 'Account restrictions');
  assert.equal(await evaluate("document.querySelectorAll('.is-exclusive .workspace-account-lock').length"), 1);
  assert.equal(workbench.snapshot.workspaces.find(w => w.repoId === repoId && w.isolated).exclusiveAccount, undefined);
  await blocked();
  await captureRestore('exclusive-conflict.png');
  // Verify the recovery command without adding a worker to the shared sidebar fixture.
  const originalCall = workbench.call.bind(workbench);
  let requested;
  workbench.call = (method, input) => {
    if (method !== 'newTask') return originalCall(method, input);
    requested = input;
    return workbench.snapshot;
  };
  await click('.exclusive-warning button');
  await until(() => requested);
  assert.deepEqual(requested, { workspaceId });
  delete workbench.call;
  // Wait for the renderer to apply the simulated creation response before switching.
  await until(() => evaluate("document.querySelector('.is-exclusive .repository-row')?.ariaBusy === 'false'"));
  const beforeWorker = reads.length;
  await click('.is-exclusive .workspace-delegated .workspace-select');
  await until(() => evaluate("!document.querySelector('.exclusive-pin') && !!document.querySelector('.workspace-delegated .selected')"));
  // The selection renders before the workbench batches its route checks.
  await until(() => reads.length > beforeWorker);
  const workerId = workbench.snapshot.workspaces.find(w => w.id === workbench.snapshot.activeId).workerId;
  assert.ok(workerId);
  assert.deepEqual(reads.slice(beforeWorker), [[{ repoId, workerId }]], 'activation rechecks only the changed scope');
  mainState = 'exclusive';
  workerState = 'exclusive';
  work.status = 'signed-in';
  const beforeMain = reads.length;
  await click('.is-exclusive .workspace-select');
  await until(() => evaluate(`${pin} === 'Work'`));
  await until(() => reads.length > beforeMain);
  assert.equal(await evaluate("document.querySelector('.composer-editor').textContent"), draft);
  assert.deepEqual(reads.slice(beforeMain), [[{ repoId }]]);

  let release;
  const stale = response(reads[0]);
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
  await until(() => evaluate(`${pin} === 'Work' && !${disabled}`));
  mainState = 'conflict';
  workbench.invalidateModelCatalogs();
  await until(() => evaluate(`${warning}?.includes('Start a new conversation')`));
  await blocked();
  await captureRestore('exclusive-conflict-narrow.png');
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

async function checkExclusiveHeader({ call, evaluate, until, captureRestore, click, hover, key }) {
  const toggle = '.is-exclusive .repository-toggle';
  const action = '.is-exclusive .repository-row [aria-label="New Orchestrator in lucidity"]';
  const layout = () => evaluate(`(() => {
    const button = document.querySelector('${toggle}');
    const name = button.querySelector('.repository-name');
    const lock = button.querySelector('.repository-lock');
    const text = lock.querySelector('span');
    const icon = lock.querySelector('svg').getBoundingClientRect();
    const [label, badge, bounds] = [name, lock, button].map(element => element.getBoundingClientRect());
    const controls = button.nextElementSibling;
    const actions = controls.getBoundingClientRect();
    return { height: button.parentElement.getBoundingClientRect().height, inline: Math.abs((label.top + label.bottom) - (badge.top + badge.bottom)) < 2,
      after: badge.left - label.right, trailing: bounds.right - badge.right,
      lockVisible: icon.top >= badge.top && icon.bottom <= badge.bottom + 1 && icon.right <= badge.right + 1,
      textVisible: text.getBoundingClientRect().top < badge.bottom - 1,
      clearOfActions: badge.right <= actions.left || badge.top >= actions.bottom,
      nameClipped: name.scrollWidth > name.clientWidth, controls: getComputedStyle(controls).opacity };
  })()`);
  const originalSidebarWidth = await evaluate("document.querySelector('.workbench').style.getPropertyValue('--sidebar-width')");
  const badgeColors = await evaluate(`(() => {
    const badge = document.querySelector('.repository-lock');
    const style = getComputedStyle(badge);
    const context = document.createElement('canvas').getContext('2d');
    const rgba = color => {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data);
    };
    return { badge: rgba(style.color), repository: rgba(style.getPropertyValue('--repository-tint').trim()) };
  })()`);
  assert.deepEqual(badgeColors.badge, badgeColors.repository, 'the badge uses the repository’s assigned warm tint');
  for (const [width, sidebarWidth, zoom] of [[1280, 350, 1], [1200, 250, 1.3]]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
    await evaluate(`document.body.style.zoom = ${zoom}; document.querySelector('.workbench').style.setProperty('--sidebar-width', '${sidebarWidth}px')`);
    await hover('.composer-editor');
    const idle = await layout();
    assert.equal(idle.controls, '0');
    assert.ok(idle.inline && idle.after > 0 && idle.lockVisible && idle.textVisible && !idle.nameClipped, JSON.stringify({ width, idle }));
    assert.ok(Math.abs(idle.trailing - 5 * zoom) < 1);
    assert.equal(await evaluate("document.querySelector('.repository-lock').title"), 'Work · Codex only');
    await captureRestore(`exclusive-header-idle-${width}.png`);

    await hover(action);
    await until(async () => (await layout()).controls === '1');
    const hovered = await layout();
    assert.equal(hovered.height, idle.height, 'hover keeps a single header row');
    assert.ok(hovered.inline && hovered.lockVisible && hovered.clearOfActions && !hovered.nameClipped, JSON.stringify({ width, hovered }));
    assert.equal(hovered.textVisible, width === 1280, 'only hide the account text when the actions leave too little space');
    assert.ok(Math.abs(hovered.trailing - 5 * zoom) < 1);
    assert.ok(await evaluate(`(() => {
      const button = document.querySelector(${JSON.stringify(action)});
      const {x, y, width, height} = button.getBoundingClientRect();
      return !button.disabled && document.elementFromPoint(x + width / 2, y + height / 2)?.closest('button') === button;
    })()`), 'the repository action remains clickable on hover');
    await captureRestore(`exclusive-header-hover-${width}.png`);
    await hover('.composer-editor');
    await key('Tab', 'Tab', 9);
    await evaluate(`document.querySelector('${toggle}').focus()`);
    assert.deepEqual(await layout(), hovered, 'keyboard focus reveals the same layout as hover');
    await key('Tab', 'Tab', 9);
    assert.equal(await evaluate("document.activeElement.getAttribute('aria-label')"), 'Close lucidity');
    await click('.composer-editor');
    await call('Emulation.setTouchEmulationEnabled', { enabled: true });
    await until(() => evaluate("matchMedia('(hover: none)').matches"));
    const touch = await layout();
    assert.equal(touch.controls, '1');
    assert.ok(touch.inline && touch.lockVisible && touch.clearOfActions, JSON.stringify({ width, touch }));
    await call('Emulation.setTouchEmulationEnabled', { enabled: false });
    await until(() => evaluate("matchMedia('(hover: hover)').matches"));
  }
  const originalName = await evaluate(`(() => {
    const name = document.querySelector('${toggle} .repository-name');
    const original = name.textContent;
    name.firstChild.data = 'a-very-long-repository-name-without-any-breaks'.repeat(3);
    return original;
  })()`);
  await hover(action);
  const long = await layout();
  assert.ok(long.inline && long.nameClipped && long.lockVisible && !long.textVisible && long.clearOfActions, 'a very long name truncates beside the lock');
  await evaluate(`document.querySelector('${toggle} .repository-name').firstChild.data = ${JSON.stringify(originalName)}`);
  assert.equal(await evaluate("document.querySelector('.is-exclusive').getAttribute('aria-label')"), 'lucidity, Work · Codex only');
  assert.equal(await evaluate("document.querySelector('.repository-lock').getAttribute('aria-hidden')"), 'true');
  assert.match(await evaluate(`document.querySelector('${toggle}').title`), /Work · Codex only/);
  await evaluate(`document.body.style.removeProperty('zoom'); document.querySelector('.workbench').style.setProperty('--sidebar-width', ${JSON.stringify(originalSidebarWidth)})`);
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
}
