import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

/** Settings and live status updates in the production sidebar, using synthetic turns only. */
export async function checkWorktreeActivity({ call, evaluate, click, until, clients, snapshot, publish, output }) {
  const originalActiveId = snapshot.activeId;
  const workspace = snapshot.workspaces.find(item => item.isolated);
  snapshot.activeId = workspace.id;
  const saved = structuredClone(workspace);
  const label = '.workspace-row.selected .workspace-label';
  const title = `${label} .worktree-descriptive-name`;
  const key = async (key, code, windowsVirtualKeyCode) => {
    await call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, ...(key === 'Enter' ? {text:'\r'} : {}) });
    await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
  };
  const settings = async () => {
    for (const response of clients) response.write(`data: ${JSON.stringify({ type: 'command', command: 'settings' })}\n\n`);
    await until(() => evaluate(`!!document.querySelector('#worktree-activity')`));
    await evaluate(`document.querySelector('#worktree-activity').scrollIntoView({block:'center'})`);
  };
  const screenshot = async name => writeFile(path.join(output, `${name}.png`), Buffer.from((await call('Page.captureScreenshot')).data, 'base64'));
  const choose = async value => {
    await evaluate(`(() => { const select = document.querySelector('#worktree-activity'); select.value = ${JSON.stringify(value)}; select.dispatchEvent(new Event('change', {bubbles:true})); })()`);
    await until(() => evaluate(`localStorage.getItem('lucidity.worktree-activity.v1') === ${JSON.stringify(value)}`));
  };
  workspace.status = 'running'; workspace.hasActiveTurn = true;
  publish(snapshot);
  await until(() => evaluate(`!!document.querySelector(${JSON.stringify(`${label} canvas`)})`));
  await settings();
  assert.equal(await evaluate(`document.querySelector('#worktree-activity').value`), 'orb', 'orb is the default');
  assert.equal(await evaluate(`!!document.querySelector('.worktree-activity-preview canvas')`), true);
  await screenshot('worktree-activity-settings');
  // Keep the setting keyboard reachable; choices use the same change event as the native select.
  await evaluate(`document.querySelector('#worktree-activity').focus()`);
  await key('Tab', 'Tab', 9);
  await call('Input.dispatchKeyEvent', {type:'keyDown', key:'Tab', code:'Tab', windowsVirtualKeyCode:9, modifiers:8});
  await call('Input.dispatchKeyEvent', {type:'keyUp', key:'Tab', code:'Tab', windowsVirtualKeyCode:9, modifiers:8});
  assert.equal(await evaluate(`document.activeElement === document.querySelector('#worktree-activity') && document.activeElement.matches(':focus-visible')`), true);
  await choose('shimmer');
  await click('.settings-back');
  await until(() => evaluate(`document.querySelector(${JSON.stringify(label)})?.classList.contains('workspace-label-shimmer')`));
  await until(() => evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(title)})).animationPlayState === 'running'`));
  assert.equal(await evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(title)})).animationDuration`), '2s');
  await screenshot('worktree-shimmer');
  await settings();
  await choose('none');
  await click('.settings-back');
  assert.equal(await evaluate(`!!document.querySelector(${JSON.stringify(`${label} canvas`)})`), false);
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(label)}).classList.contains('workspace-label-shimmer')`), false);
  const geometry = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(title)}).getBoundingClientRect(); return [el.x,el.y]; })()`);
  await settings(); await choose('orb'); await click('.settings-back');
  await until(() => evaluate(`!!document.querySelector(${JSON.stringify(`${label} canvas`)})`));
  assert.deepEqual(await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(title)}).getBoundingClientRect(); return [el.x,el.y]; })()`), geometry, 'orb does not move the name');
  await evaluate(`void (window.fixtureOrb = document.querySelector(${JSON.stringify(`${label} canvas`)}))`);
  // Tool-only, unknown, shell and between-tool phases must retain the same canvas and never show the branch icon.
  for (const [index, tools] of [[], [{ name: 'exec_command', afterChars: 0 }], [{ name: 'unknown_tool', afterChars: 0 }], []].entries()) {
    const message = `[data-message-id="activity-fixture-${index}"]`;
    workspace.messages = [...saved.messages, { id: `activity-fixture-${index}`, role: 'assistant', text: '', live: true, tools }];
    publish(snapshot);
    await until(() => evaluate(`!!document.querySelector(${JSON.stringify(message)})`));
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(`${label} canvas`)}) === window.fixtureOrb`), true);
    assert.equal(await evaluate(`!!document.querySelector(${JSON.stringify(`${label} .workspace-icon > svg`)})`), false);
    assert.equal(await evaluate(`!!document.querySelector(${JSON.stringify(`${message} .chat-activity canvas`)})`), true, 'chat keeps a fallback orb during tool-only work');
  }
  await screenshot('worktree-orb');
  for (const status of ['needs-approval', 'failed', 'interrupted', 'idle']) {
    workspace.status = status; publish(snapshot);
    await until(() => evaluate(`!document.querySelector(${JSON.stringify(`${label} canvas`)})`));
  }
  workspace.status = 'running'; workspace.hasActiveTurn = false; publish(snapshot);
  await until(() => evaluate(`document.querySelector('.workspace-row.selected .workspace-select')?.getAttribute('aria-label').includes('Working')`));
  assert.equal(await evaluate(`!!document.querySelector(${JSON.stringify(`${label} canvas`)})`), false, 'queued work is not executing');
  workspace.hasActiveTurn = true;
  for (const field of ['preparing', 'lifecycle']) {
    workspace[field] = field === 'preparing' ? true : { state: 'running' }; publish(snapshot);
    await until(() => evaluate(`!document.querySelector(${JSON.stringify(`${label} canvas`)})`));
    delete workspace[field];
  }
  publish(snapshot);
  await settings(); await choose('shimmer'); await click('.settings-back');
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  assert.equal(await evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(title)})).animationName`), 'none');
  assert.notEqual(await evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(title)})).webkitTextFillColor`), 'rgba(0, 0, 0, 0)', 'reduced motion keeps text readable');
  await call('Emulation.setEmulatedMedia', { features: [] });
  await settings();
  await call('Emulation.setDeviceMetricsOverride', { width: 760, height: 780, deviceScaleFactor: 1, mobile: false });
  await evaluate(`document.querySelector('#worktree-activity').scrollIntoView({block:'center'})`);
  assert.equal(await evaluate(`document.querySelector('.settings-main').scrollWidth > document.querySelector('.settings-main').clientWidth`), false);
  await screenshot('worktree-activity-settings-narrow');
  await click('.settings-back');
  await call('Page.reload');
  await until(() => evaluate(`!!document.querySelector('.composer-editor')`));
  await settings();
  assert.equal(await evaluate(`document.querySelector('#worktree-activity').value`), 'shimmer', 'non-default preference survives reopening');
  await click('.settings-back');
  await call('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
  const name = workspace.name.replace(`${workspace.repoId} / `, '');
  const reviewSelector = `.workspace-select[aria-label=${JSON.stringify(name + ', Ready to review')}]:has(.workspace-icon-ready .lucide-git-branch)`;
  const main = snapshot.workspaces.find(item => !item.isolated && item.repoId === workspace.repoId);
  snapshot.activeId = main.id;
  workspace.status = 'idle'; workspace.hasActiveTurn = false; workspace.queue = [];
  workspace.completedTurnId = 'fixture-finished-turn';
  publish(snapshot);
  await until(() => evaluate(`!!document.querySelector(${JSON.stringify(reviewSelector)})`));
  assert.equal(await evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(reviewSelector)}).querySelector('.workspace-icon')).color`), 'rgb(223, 191, 129)');
  await screenshot('worktree-ready-to-review');
  snapshot.activeId = workspace.id;
  publish(snapshot);
  await until(() => evaluate(`!document.querySelector(${JSON.stringify(reviewSelector)}) && document.querySelector('.workspace-row.selected .workspace-select').getAttribute('aria-label').endsWith(', Idle')`));
  await until(() => evaluate(`JSON.parse(localStorage.getItem('workbench')).reviewedWorktreeRuns?.[${JSON.stringify(workspace.id)}] === 'fixture-finished-turn'`));
  snapshot.activeId = main.id;
  publish(snapshot);
  await until(() => evaluate(`document.querySelector('.workspace-row.selected .workspace-select').getAttribute('aria-label').startsWith('Main,')`));
  assert.equal(await evaluate(`!!document.querySelector(${JSON.stringify(reviewSelector)})`), false, 'the same completion stays read after leaving');
  workspace.completedTurnId = 'fixture-next-turn';
  publish(snapshot);
  await until(() => evaluate(`!!document.querySelector(${JSON.stringify(reviewSelector)})`));
  await settings();
  snapshot.activeId = workspace.id;
  publish(snapshot);
  await until(() => evaluate(`!!document.querySelector(${JSON.stringify('.workspace-row.selected ' + reviewSelector)})`));
  await click('.settings-back');
  await until(() => evaluate(`!document.querySelector(${JSON.stringify(reviewSelector)})`));
  Object.keys(workspace).forEach(key => delete workspace[key]); Object.assign(workspace, saved);
  snapshot.activeId = originalActiveId;
  publish(snapshot);
  console.log('PASS: activity choices, stable tool fallback, idle/attention/queue exclusions, reduced motion, narrow preview, persistence and unread completion acknowledgement.');
}
