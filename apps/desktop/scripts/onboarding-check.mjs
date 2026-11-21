import assert from 'node:assert/strict';

/** Runs against the built renderer. No real pairing, folder access or installation. */
export async function checkOnboarding({ call, evaluate, click, button, waitFor, until, screenshot, connection, settings, folderCalls }) {
  await waitFor('.onboarding');
  assert.equal(await evaluate(`!!document.querySelector('.handle-dialog')`), false, 'handle offer does not overlap computer setup');
  assert.equal(await evaluate(`document.querySelector('.onboarding').getBoundingClientRect().height === innerHeight`), true, 'onboarding fills the window');
  await screenshot('onboarding-computer');
  await call('Emulation.setDeviceMetricsOverride', { width: 760, height: 640, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate(`document.querySelector('.onboarding').scrollWidth <= innerWidth`), true, 'compact setup has no horizontal overflow');
  await screenshot('onboarding-compact');
  await call('Emulation.setDeviceMetricsOverride', { width: 1480, height: 960, deviceScaleFactor: 1, mobile: false });
  await click('.onboarding-options button:first-child');
  assert.equal(await evaluate(`document.querySelector('.onboarding-actions .primary-button').disabled`), true, 'a remote connection cannot authorize local setup');
  assert.match(await evaluate(`document.querySelector('.onboarding-explanation').textContent`), /not available/);
  connection.view.localComputerId = 'fixture-computer'; settings.update({ readOnly: true });
  await button('Use on this device'); await button('Continue');
  await button('Add repository folders');
  await until(() => evaluate(`document.querySelector('.repository-folder-add [role=status]')?.textContent.includes('2 repositories')`));
  assert.equal(folderCalls(), 1);
  await screenshot('onboarding-repositories');
  settings.update({ computer: { id: 'changed' } });
  await until(() => evaluate(`document.querySelector('.onboarding-actions .primary-button').disabled`));
  settings.update({ computer: { id: 'fixture-computer' } });
  await button('Open Lucidity'); await waitFor('.welcome');
  assert.equal(await evaluate(`localStorage.getItem('desktop-onboarding:fixture')`), 'done');
  await call('Page.reload'); await waitFor('.mode-switcher');
  assert.equal(await evaluate(`!!document.querySelector('.onboarding')`), false);
  // Reopen through the permanent entry, test remote access and skip without resetting completion.
  await click('.mode-more .popover-trigger'); await button('Set up a computer'); await waitFor('.onboarding');
  connection.view.localComputerId = undefined; settings.update({});
  await click('.onboarding-options button:nth-child(2)'); await button('Continue');
  assert.equal(await evaluate(`!!document.querySelector('.repository-folder-add')`), false, 'remote setup cannot grant local folders');
  await button('Set up later'); await waitFor('.welcome');
}
