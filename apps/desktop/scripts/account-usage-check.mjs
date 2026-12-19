// Run composer-check.mjs with Chrome and dist paths followed by --account-usage-only.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function checkAccountUsage({ connection, workbench, accountReads, call, evaluate, replaceDraft, until, output }) {
  const work = { provider: 'codex', id: '019c1234-5678-789a-8bcd-123456789012', label: 'Work', isDefault: false };
  const personal = { provider: 'codex', id: 'current', label: 'Current computer account', isDefault: true };
  const research = { provider: 'claude', id: 'current', label: 'Research · lee+lab@example.test', isDefault: true };
  const trigger = '.composer-usage-trigger';
  const click = selector => evaluate(`document.querySelector('${selector}').click()`);
  const panel = "document.querySelector('.account-usage')";
  const shown = text => until(() => evaluate(`${panel}?.innerText.includes(${JSON.stringify(text)})`));
  const close = async () => {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until(() => evaluate(`!${panel} && document.activeElement.matches('${trigger}')`));
  };
  const shot = async name => {
    await evaluate('document.fonts.ready.then(() => true)');
    const markup = await evaluate(`${panel}.outerHTML`);
    const { nodes } = await call('Accessibility.getFullAXTree');
    const names = nodes.map(node => [node.name?.value, node.description?.value].join(' ')).join('\n');
    for (const text of [markup, names]) {
      assert.doesNotMatch(text, /Current computer account|lee\+lab|alex\.dev|example\.test|•••|@example/i);
    }
    if (name === 'inspect') {
      assert.match(names, /Refresh Personal · Codex/);
      assert.match(names, /Research/);
    }
    if (name === 'email-only') assert.match(names, /Refresh Account · Codex/);
    if (name === 'conflict') assert.match(names, /Refresh Work · Codex/);
    if (name === 'signed-out') assert.match(names, /Sign in to Work/);
    assert.ok(await evaluate(`(() => { const r=${panel}.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 &&
      r.right <= innerWidth && r.bottom <= innerHeight && [...${panel}.querySelectorAll('button,.usage-scroll')].every(e => e.scrollWidth <= e.clientWidth+1); })()`), name);
    const clip = await evaluate(`(() => { const r=${panel}.getBoundingClientRect(); return {
      x:r.x-8, y:r.y-8, width:r.width+16, height:r.height+56, scale:1 }; })()`);
    await writeFile(join(output, 'account-' + name + '.png'), Buffer.from((await call('Page.captureScreenshot', { clip })).data, 'base64'));
  };
  const size = (width, height, deviceScaleFactor) => call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const finish = async (index, state = 'available', others = [personal, research], required = false, active = work, ownershipConflict) => {
    await until(() => accountReads.length > index);
    const req = accountReads[index];
    const { provider, id } = req.query.inspect ?? active;
    const reading = { provider, id, state };
    if (state === 'available') reading.data = { provider, status: state, sampledAt: new Date().toISOString(),
      windows: [300, 10080].map((minutes, i) => ({ id: String(i), label: i ? 'Weekly' : '5 hours',
        usedPercent: id === 'current' ? 18 : i ? 37 : 88, windowMinutes: minutes, resetsAt: new Date(Date.now() + minutes * 30000).toISOString() })) };
    req.finish({ active, others, required, reading, ownershipConflict });
  };
  await size(1240, 840, 1);
  await replaceDraft('Review the changes before committing.');
  connection.view.presence.runtime = { protocol: 1, features: ['code', 'provider-accounts', 'usage'],
    permissions: ['coding'], defaults: { chat: 'claude', code: 'codex' }, providers: {
      claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'login_required', allowance: 'unknown', accountScoped: true },
    } };
  workbench.reconcile();
  await click(trigger);
  await until(() => evaluate("document.querySelector('.composer-usage-content')?.textContent.includes('Update Lucidity')"));
  await close();
  assert.equal(accountReads.length, 0);
  await evaluate("window.previousUsageButton = document.querySelector('.composer-usage-trigger'); true");
  connection.view.presence.runtime.features.push('account-usage');
  workbench.reconcile();
  await until(() => !!workbench.snapshot.usage.accountScope);
  await until(() => evaluate("!window.previousUsageButton.isConnected"));
  const before = workbench.snapshot.workspaces[0];
  const tip = "document.querySelector('.composer-actions button[aria-describedby]')";
  for (const [selector, label] of [['.composer-mcp-trigger', 'MCP connections'], [trigger, 'Check usage']]) {
    const button = `document.querySelector('${selector}')`;
    const point = await evaluate(`(() => { const r=${button}.getBoundingClientRect(); return { x:r.x+8, y:r.y+8 }; })()`);
    const checkTip = () => until(() => evaluate(`${tip} === ${button} && document.getElementById(${button}.getAttribute('aria-describedby'))?.textContent === '${label}'`));
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    await checkTip();
    const clip = { x: point.x - 190, y: point.y - 100, width: 400, height: 142, scale: 2 };
    await writeFile(join(output, selector.slice(1) + '.png'), Buffer.from((await call('Page.captureScreenshot', { clip })).data, 'base64'));
    await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
    await until(() => evaluate(`!${tip}`));
    await evaluate(`${button}.focus()`);
    await checkTip();
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until(() => evaluate(`!${tip} && document.activeElement === ${button}`));
  }
  const orb = async () => {
    await until(() => evaluate(`!!document.querySelector('${trigger}[aria-busy=true] canvas')`));
    assert.ok(await evaluate(`!${panel} && !${tip} && document.querySelector('${trigger}').getAttribute('aria-expanded') === 'false' &&
      document.querySelector('${trigger} canvas').getBoundingClientRect().width === 20 &&
      [...document.querySelectorAll('[role=status]')].some(el => el.textContent === 'Checking usage…')`));
  };
  const idle = () => until(() => evaluate(`!${panel} && !!document.querySelector('${trigger}[aria-busy=false]')`));
  await click(trigger);
  await orb();
  await until(() => accountReads.length === 1);
  const clip = await evaluate(`(() => { const r = document.querySelector('${trigger}').getBoundingClientRect();
    return { x: Math.max(0, r.x - 210), y: r.y - 140, width: 450, height: 205, scale: 2 }; })()`);
  await writeFile(join(output, 'account-loading.png'), Buffer.from((await call('Page.captureScreenshot', { clip })).data, 'base64'));
  await close();
  await idle();
  await click(trigger);
  await orb();
  await evaluate("document.querySelector('.composer-editor').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))");
  await idle();
  await click(trigger);
  await orb();
  await click(trigger);
  await idle();
  await click(trigger);
  await orb();
  assert.equal(accountReads.length, 1, 'reopening shares the pending check');

  // A change in account health creates a new scope while the previous request is pending.
  connection.view.presence.runtime.providers.codex.auth = 'authenticated';
  workbench.reconcile();
  await until(() => accountReads.length === 2);
  await orb();
  const previousScope = accountReads.shift();
  accountReads.shift().finish(undefined);
  await shown('Couldn’t check usage');
  assert.ok(await evaluate(`document.activeElement === ${panel} && !document.querySelector('${trigger} canvas')`));
  await shot('failure');
  await click('.usage-header .icon-button');
  await shown('Retrying');
  assert.equal(await evaluate(`!!document.querySelector('${trigger} canvas')`), false);
  await finish(0);
  await shown('2 other accounts');
  assert.ok(await evaluate(`document.activeElement === ${panel} && !document.querySelector('${trigger} canvas')`));
  previousScope.finish({ active: personal, others: [], required: false,
    reading: { provider: 'codex', id: 'current', state: 'signed-out' } });
  assert.equal(await evaluate(`${panel}.querySelectorAll('progress').length`), 2);
  assert.equal(await evaluate(`${panel}.innerText.match(/Resets/g).length`), 2);
  await shot('active');
  await click('.usage-others > button');
  await click('.usage-other button');
  await finish(1);
  await shown('18% used');
  await shown('Work · Codex');
  assert.deepEqual(accountReads[1].query.inspect, { provider: 'codex', id: 'current' });
  await shot('inspect');
  await click('.usage-header .icon-button');
  await until(() => accountReads.length === 3);
  await click('.usage-other:last-child button');
  await shown('Checking usage');
  await shown('Refreshing');
  assert.ok(await evaluate(`!${panel}.querySelector('.usage-header canvas') && !document.querySelector('${trigger} canvas')`));
  await shot('refresh');
  await finish(3, 'unavailable');
  await shown('Usage unavailable');
  await shown('37% used');
  await finish(2);
  await until(() => evaluate(`!${panel}.innerText.includes('Refreshing')`));
  await shot('error');
  await close();
  await size(540, 540, 1.3);
  await click(trigger);
  await orb();
  await finish(4, 'available', [{ ...personal, label: 'Personal Research and Side Projects' }], false,
    { ...work, label: 'Customer Analytics Migration & Reporting' });
  await shown('1 other account');
  assert.ok(await evaluate(`document.activeElement === ${panel}`));
  await click('.usage-others > button');
  await shot('narrow');
  await close();
  await size(1000, 700, 1);
  await click(trigger);
  await finish(5, 'available', [], true, { ...work, label: 'Work · alex.dev@example.test' }, true);
  await shown('Required');
  await shown('different account');
  assert.equal(await evaluate(`${panel}.innerText.includes('In use') || !!${panel}.querySelector('.usage-others')`), false);
  await shot('conflict');
  await close();
  await click(trigger);
  await finish(6, 'available', [], true, { ...work, label: 'alex.dev@example.test' });
  await shown('Account · Codex');
  await shot('email-only');
  await close();
  for (const [index, state, text] of [[7, 'available', '37% used'], [8, 'signed-out', 'Sign in to Work'], [9, 'unverified', 'Check account']]) {
    await click(trigger);
    await finish(index, state, [], true, state === 'signed-out' ? { ...work, label: 'Work · alex.dev@example.test' } : work);
    await shown(text);
    assert.equal(await evaluate(`!!${panel}.querySelector('.usage-others')`), false);
    await shown(state === 'available' ? 'In use' : 'Required');
    assert.equal(await evaluate(`${panel}.querySelectorAll('progress').length`), state === 'available' ? 2 : 0);
    await shot(state);
    if (state === 'unverified') {
      await click('.usage-status button');
      await until(() => evaluate(`!${panel} && document.querySelector('button[aria-current=page]')?.textContent.includes('AI accounts')`));
      break;
    }
    await close();
  }
  assert.equal(await evaluate("document.querySelector('.composer-editor').innerText.trim()"), 'Review the changes before committing.');
  const after = workbench.snapshot.workspaces[0];
  assert.deepEqual(after.sessions, before.sessions);
  assert.equal(after.provider, before.provider);
  console.log('PASS: usage loading orb, dismissal, scope changes, retry, inspection, resets, independent refresh, protected states, older computers, keyboard and retained draft.');
}
