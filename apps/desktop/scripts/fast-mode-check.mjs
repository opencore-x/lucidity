// Run composer-check.mjs with Chrome and dist paths followed by --fast-mode-only.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function checkFastMode({ connection, workbench, modelRequests, sent, call, evaluate, replaceDraft, until, output }) {
  const workspaceId = workbench.snapshot.workspaces[0].id;
  const choose = (provider, model) => workbench.call('settings',
    { workspaceId, provider, model, effort: 'high', permissionMode: 'auto', runCommand: '' });
  const button = "document.querySelector('.composer-fast-trigger')";
  const state = on => until(() => evaluate(on == null ? `!${button}` : `${button}?.getAttribute('aria-pressed') === '${on}'`));
  const capture = async name => {
    await evaluate('document.fonts.ready.then(() => true)');
    const clip = await evaluate(`(() => {
      const bar = document.querySelector('.composer-actions');
      if (bar.scrollWidth > bar.clientWidth + 1) throw Error('Toolbar overflow');
      for (const selector of ['.mode-button', '.composer-mcp-trigger', '.composer-usage-trigger', '.send-button']) {
        if (!bar.querySelector(selector)?.offsetWidth) throw Error('Missing ' + selector);
      }
      const r = bar.getBoundingClientRect();
      return { x:r.x-6, y:r.y-88, width:r.width+12, height:r.height+94, scale:2 };
    })()`);
    await writeFile(join(output, 'fast-' + name + '.png'), Buffer.from((await call('Page.captureScreenshot', { clip })).data, 'base64'));
  };
  await call('Emulation.setDeviceMetricsOverride', { width: 620, height: 530, deviceScaleFactor: 1, mobile: false });
  await replaceDraft('Review the changes.');
  connection.view.presence.runtime = { protocol: 1, features: ['code', 'models', 'usage'],
    permissions: ['coding'], defaults: { chat: 'claude', code: 'claude' }, providers: {
      claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' },
    } };
  workbench.reconcile();
  await choose('codex', 'default');
  const codex = await until(() => modelRequests.find(r => r.provider === 'codex'));
  await state(null);
  await capture('loading');
  const astra = { id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', isDefault: true, efforts: ['high'], supportsFastMode: true };
  codex.resolve([astra, { id: 'standard', label: 'Standard', efforts: ['high'], supportsFastMode: false }]);
  await state(false);
  await capture('off');
  const point = await evaluate(`(() => { const r=${button}.getBoundingClientRect(); return { x:r.x+8, y:r.y+8 }; })()`);
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
  const hint = text => until(() => evaluate(`document.getElementById(${button}.getAttribute('aria-describedby'))?.textContent.includes('${text}')`));
  await hint('May cost more');
  await capture('hint');
  await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 0, y: 0 });
  await evaluate(`${button}.focus()`);
  await hint('May cost more');
  for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : '' });
  await state(true);
  assert.equal(await evaluate(`getComputedStyle(${button}).color`), 'rgb(120, 186, 255)');
  await capture('on');
  await call('Emulation.setDeviceMetricsOverride', { width: 1240, height: 840, deviceScaleFactor: 1, mobile: false });
  for (const tool of ['mcp', 'usage']) {
    await evaluate(`document.querySelector('.composer-${tool}-trigger').focus()`);
    await until(() => evaluate(`!!document.querySelector('.composer-${tool}-trigger[aria-describedby]')`));
    await capture(tool);
  }
  await evaluate("document.querySelector('.composer-usage-trigger').click()");
  await until(() => evaluate("!!document.querySelector('.composer-usage-trigger[aria-busy=true] canvas')"));
  await capture('orb');
  await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await state(true);
  await call('Emulation.setDeviceMetricsOverride', { width: 620, height: 530, deviceScaleFactor: 1, mobile: false });
  await evaluate("document.querySelector('.send-button').click()");
  await until(() => sent.length === 1);
  assert.deepEqual(sent[0].fastMode, { provider: 'codex', model: astra.id });
  await choose('codex', 'standard');
  await state(null);
  await capture('unsupported');
  await choose('codex', 'default');
  await state(false);
  await evaluate(`${button}.click()`);
  await state(true);
  await choose('claude', 'opus');
  const claude = await until(() => modelRequests.find(r => r.provider === 'claude'));
  claude.resolve([{ id: 'opus', resolvedId: 'claude-opus-fixture', label: 'Opus', efforts: ['high'], supportsFastMode: true }]);
  await state(false);
  await evaluate(`${button}.focus()`);
  await hint('Requires usage credits');
  await capture('switch');
  await evaluate(`${button}.click()`);
  await state(true);
  workbench.invalidateModelCatalogs();
  await state(null);
  const changed = await until(() => modelRequests.find(r => r.provider === 'claude' && r !== claude));
  changed.resolve([{ id: 'opus', resolvedId: 'claude-opus-fixture', label: 'Opus', efforts: ['high'], supportsFastMode: true }]);
  await state(false);
  await capture('account');
  await evaluate(`${button}.click()`);
  await state(true);
  await evaluate(`${button}.click()`);
  await state(false);
  const reload = workbench.call('providerModels', { workspaceId, provider: 'claude', refresh: true }).catch(() => {});
  const retry = await until(() => modelRequests.find(r => r.provider === 'claude' && r !== claude && r !== changed));
  retry.reject(Error('Model discovery failed'));
  await reload;
  await state(null);
  console.log('PASS: Fast discovery, keyboard, cost hints, default send, provider, model and account switches.');
}
