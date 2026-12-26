import assert from 'node:assert/strict';

export async function checkSettings({ fixture, evaluate, click, text, button, waitFor, until, screenshot, call }) {
  const choose = (selector, value) => evaluate(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); e.value=${JSON.stringify(value)}; e.dispatchEvent(new Event('change',{bubbles:true})); })()`);
  const category = label => evaluate(`([...document.querySelectorAll('.settings-sidebar nav button')].find(b=>b.textContent===${JSON.stringify(label)})).click()`);
  const confirm = label => evaluate(`([...document.querySelectorAll('.settings-confirm[open] footer button')].find(b=>b.textContent===${JSON.stringify(label)})).click()`);
  const field = selector => evaluate(`document.querySelector(${JSON.stringify(selector)})?.value`);
  const enabled = selector => until(() => evaluate(`document.querySelector(${JSON.stringify(selector)}) && !document.querySelector(${JSON.stringify(selector)}).matches(':disabled')`));
  const key = async key => { for (const type of ['keyDown', 'keyUp']) await call('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: 27 }); };
  fixture.update({ readOnly: true });
  await click('.mode-more .popover-trigger'); await button('Settings'); await waitFor('.settings-page[open]');
  await category('Computer'); await waitFor('#computer-name');
  assert.equal(await field('#computer-name'), 'Studio computer');
  assert.equal(await evaluate(`document.querySelector('#computer-name').matches(':disabled')`), true);
  assert.equal(fixture.writes.length, 0);
  await button('Use on this device'); await enabled('#allow-in-place');
  fixture.failWrite(true); await click('#allow-in-place');
  await until(() => evaluate(`document.querySelector('.settings-error')?.textContent.includes('Fixture save rejected')`));
  assert.equal(await evaluate(`document.querySelector('#allow-in-place').checked`), true);
  fixture.failWrite(false); await click('[aria-label="Reload computer settings"]'); await enabled('#computer-name');
  await text('#computer-name', 'Desktop draft'); await category('Appearance');
  assert.deepEqual(await evaluate(`(() => {
    const group = document.querySelector('[aria-labelledby="code-activity-heading"]');
    return [...group.querySelectorAll(':scope > .setting-row .setting-control > *')].map(control => control.id);
  })()`), ['worktree-activity', 'aurora-work', 'aurora-create', 'aurora-archive']);
  assert.equal(await evaluate(`document.querySelector('.worktree-activity-preview').previousElementSibling.querySelector('input')?.id`), 'aurora-archive');
  await category('Computer');
  assert.equal(await field('#computer-name'), 'Desktop draft');
  await key('Escape'); await waitFor('.settings-confirm[open]'); await key('Escape');
  assert.equal(await evaluate(`Boolean(document.querySelector('.settings-page[open]'))`), true, 'Escape only dismisses the nested confirmation');
  assert.equal(await field('#computer-name'), 'Desktop draft');
  await button('Save & restart Lucid'); await waitFor('.settings-confirm[open]'); await confirm('Cancel');
  assert.equal(fixture.writes.length, 0, 'cancelled restart sends no write');
  fixture.config.machineName = 'Changed on iPhone';
  await button('Save & restart Lucid'); await confirm('Save & restart');
  await until(() => evaluate(`document.querySelector('.settings-error')?.textContent.includes('another device')`));
  assert.equal(fixture.writes.length, 0); assert.equal(await field('#computer-name'), 'Desktop draft');
  await button('Reload settings'); await confirm('Discard changes');
  await until(async () => await field('#computer-name') === 'Changed on iPhone');
  fixture.holdRead(); await click('[aria-label="Reload computer settings"]'); await until(() => fixture.readHeld);
  await text('#computer-name', 'Studio desktop'); fixture.releaseRead();
  assert.equal(await field('#computer-name'), 'Studio desktop', 'late refresh retains a newly typed draft');
  await category('Schedule'); await text('#computer-timezone', 'Invalid/Timezone');
  await button('Save & restart Lucid');
  await until(() => evaluate(`document.querySelector('.settings-error')?.textContent.includes('valid timezone')`));
  assert.equal(fixture.writes.length, 0);
  await text('#computer-timezone', 'Asia/Kolkata'); await text('#briefing-time', '09:30');
  await button('Save & restart Lucid'); await confirm('Save & restart');
  await until(() => evaluate(`document.querySelector('.settings-message[role=status]')?.textContent.includes('Computer reconnected')`));
  assert.equal(fixture.writes.length, 1);
  assert.deepEqual(fixture.writes[0].patch, { briefingTime: '09:30', machineName: 'Studio desktop', timezone: 'Asia/Kolkata' });
  assert.equal(fixture.writes[0].restart, true);
  await category('Default models');
  const firstChat = '#loadout-role-chat [data-position="0"]';
  const secondChat = '#loadout-role-chat [data-position="1"]';
  await enabled(`${secondChat} .loadout-actions`);
  assert.match(await evaluate(`document.querySelector('.settings-models-header .settings-computer-status-inline')?.textContent`), /Connected/);
  await screenshot('settings-model-loadouts');
  const catalogFilter = '[aria-label="Filter models by provider"]';
  await choose(catalogFilter, 'codex');
  await until(() => evaluate(`!document.querySelector('.loadout-catalog-provider[aria-label="Claude"]')`));
  assert.equal(await evaluate(`document.querySelector('${firstChat}')?.textContent.includes('Haiku 5.5')`), true);
  await choose(catalogFilter, 'all');
  await until(() => evaluate(`Boolean(document.querySelector('.loadout-catalog-provider[aria-label="Claude"]'))`));
  const dragSlot = (selector, event) => evaluate(`document.querySelector(${JSON.stringify(selector)})
    .dispatchEvent(new DragEvent(${JSON.stringify(event)}, { bubbles: true, cancelable: true, dataTransfer: window.loadoutDrag }))`);
  assert.equal(await evaluate(`document.querySelector('${secondChat}').draggable`), true);
  await evaluate('window.loadoutDrag = new DataTransfer()');
  await dragSlot(secondChat, 'dragstart');
  await until(() => evaluate(`document.querySelector('${secondChat}').dataset.dragging === 'true'`));
  await dragSlot(firstChat, 'dragover');
  await until(() => evaluate(`document.querySelector('${firstChat}').dataset.dragOver === 'true'`));
  assert.equal(await evaluate(`getComputedStyle(document.querySelector('${firstChat}')).animationName`), 'loadout-drop-target');
  await screenshot('settings-model-drop-target');
  await dragSlot(firstChat, 'drop');
  await evaluate('delete window.loadoutDrag');
  await until(() => fixture.config.modelLoadouts.chat[0].provider === 'codex');
  await until(() => evaluate(`document.activeElement?.matches('${firstChat}')`));
  await choose(`${firstChat} select`, 'high');
  await until(() => fixture.config.modelLoadouts.chat[0].effort === 'high');

  await click('.loadout-overrides summary');
  const voiceActions = '[aria-label="Actions for Haiku 5.5 in Voice"]';
  await enabled(voiceActions);
  await choose(voiceActions, 'earlier');
  await until(() => fixture.config.modelLoadouts.voice?.[0].provider === 'claude');
  assert.equal(fixture.config.modelLoadouts.chat[0].provider, 'codex');
  await screenshot('settings-model-role-override');
  await click('#loadout-role-voice .settings-link');
  await until(() => fixture.config.modelLoadouts.voice === undefined);
  await click('.loadout-overrides summary');

  const opus = '[aria-label="Select Claude Opus 5.5"]';
  await enabled(opus);
  await evaluate(`(() => { window.loadoutDrag = new DataTransfer(); document.querySelector(${JSON.stringify(opus)})
    .dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: window.loadoutDrag })); })()`);
  await until(() => evaluate(`Boolean(document.querySelector('#loadout-role-chat .loadout-drop-slot'))`));
  await evaluate(`(() => { const slot = document.querySelector(${JSON.stringify(firstChat)});
    slot.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: window.loadoutDrag }));
    slot.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.loadoutDrag }));
    delete window.loadoutDrag; })()`);
  await until(() => fixture.config.modelLoadouts.chat[0].model === 'opus-5.5');

  await category('Voice'); await enabled('#speech-model'); await choose('#speech-model', 'speech-two');
  await until(() => fixture.config.sttModel === 'speech-two');
  await category('Computer'); await enabled('#agent-access'); await click('#agent-access'); await waitFor('.settings-confirm[open]'); await confirm('Cancel');
  assert.equal(await evaluate(`document.querySelector('#agent-access').checked`), false);
  await click('#agent-access'); await confirm('Enable'); assert.equal(await evaluate(`document.querySelector('#agent-access').checked`), true);
  assert.equal(fixture.config.agentMode, 'off', 'machine access waits for the explicit restart save');
  await button('Discard'); await confirm('Discard changes'); await until(() => evaluate(`!document.querySelector('.settings-save-bar')`));
  fixture.update({ daemonConnected: false });
  await until(() => evaluate(`document.querySelector('#computer-name').matches(':disabled')`));
  await screenshot('settings-offline');
  fixture.update({ daemonConnected: true }); await enabled('#computer-name');
  fixture.failRead(true); await click('[aria-label="Reload computer settings"]');
  await until(() => evaluate(`document.querySelector('.settings-error')?.textContent.includes('Fixture config unavailable')`));
  fixture.failRead(false); await button('Reload settings'); await until(() => evaluate(`!document.querySelector('.settings-error')`));
  for (const [width, height, zoom] of [[1480, 960, 1], [1000, 650, 1.3]]) {
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await evaluate(`document.body.style.zoom=${zoom}`);
    for (const label of ['Default models', 'Voice', 'Schedule', 'Computer']) {
      await category(label);
      if (label === 'Default models') await enabled('[aria-label="Select Claude Haiku 5.5"]');
      const bounds = await evaluate(`(() => { const r=document.querySelector('.settings-page').getBoundingClientRect(); const main=document.querySelector('.settings-scroll'); return {right:r.right,bottom:r.bottom,innerWidth,innerHeight,overflow:main.scrollWidth>main.clientWidth}; })()`);
      assert.ok(bounds.right <= bounds.innerWidth + 1 && bounds.bottom <= bounds.innerHeight + 1); assert.equal(bounds.overflow, false);
      await screenshot(`settings-${label.toLowerCase().replaceAll(' ', '-')}-${width}-${zoom}`);
    }
    await enabled('#computer-name'); await text('#computer-name', 'Draft at app zoom');
    await evaluate(`document.querySelector('.settings-save-bar .primary-button').scrollIntoView({block:'nearest'})`);
    assert.equal(await evaluate(`(() => { const b=document.querySelector('.settings-save-bar .primary-button'), r=b.getBoundingClientRect(), s=document.querySelector('.settings-scroll'); return r.bottom<=innerHeight && r.right<=innerWidth && r.left>=0 && b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) && s.scrollWidth<=s.clientWidth; })()`), true, 'restart save stays reachable at app zoom');
    await screenshot(`settings-draft-${width}-${zoom}`);
    await button('Discard'); await confirm('Discard changes'); await until(() => evaluate(`!document.querySelector('.settings-save-bar')`));
  }
  await click('.settings-back'); await until(() => evaluate(`!document.querySelector('.settings-page')`));
  assert.equal(await evaluate(`document.querySelector('.composer-editor').getAttribute('data-draft')`), 'Keep this Code draft');
}
