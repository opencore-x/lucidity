import assert from 'node:assert/strict';

/** Runs against the built renderer using synthetic pairing and daemon state. */
export async function checkOnboarding({ call, evaluate, button, waitFor, until, screenshot, connection, settings, daemonSetup, pairing }) {
  const heading = label => until(() => evaluate(`document.querySelector('.onboarding-content h2')?.textContent.trim() === ${JSON.stringify(label)}`));
  const hasText = text => until(() => evaluate(`document.body.innerText.includes(${JSON.stringify(text)})`));
  const studio = { pairedAt: '2026-12-02T12:00:00.000Z', id: 'fixture-computer', name: 'Studio Mac', lastSeenAt: '2026-12-02T12:00:00Z' };
  const laptop = { pairedAt: '2026-12-01T12:00:00.000Z', id: 'fixture-laptop', name: 'NORTH-LAPTOP' };
  await waitFor('.onboarding');
  await heading('Set up this computer');
  assert.equal(await evaluate(`!!document.querySelector('.handle-dialog')`), false);
  assert.equal(await evaluate(`/Set up later|Explore first/.test(document.body.innerText)`), false);
  await screenshot('onboarding-first-computer');
  connection.view.connected = false;
  settings.update({});
  await heading('This computer is offline');
  await screenshot('onboarding-network');
  connection.view.signInRequired = true;
  settings.update({});
  await heading('Sign in again');
  assert.equal(await evaluate("document.querySelector('.onboarding-actions button:enabled')?.innerText"), 'Sign in again');
  await screenshot('onboarding-auth');
  connection.view.connected = true;
  connection.view.signInRequired = false;
  settings.update({});
  await heading('Set up this computer');
  await button('Use this computer');
  await heading('Couldn’t finish setup');
  await hasText('Its pairing is saved');
  await screenshot('onboarding-install-retry');
  // Exercise the passive timeout without delaying the fixture by two minutes.
  await evaluate(`(() => {
    const schedule = window.setTimeout;
    window.setTimeout = (fn, ms, ...args) => {
      if (ms === 120000) window.expireSetup = () => { window.setTimeout = schedule; fn(); };
      return schedule(fn, ms, ...args);
    };
  })()`);
  await button('Try again');
  await heading('Getting this computer ready');
  assert.equal(daemonSetup.starts, 2);
  await screenshot('onboarding-preparing');
  daemonSetup.state = { available: true, running: false };
  pairing.verifiedLocal = true;
  connection.view.workReady = true;
  settings.update({ computer: studio, daemonConnected: true, runtime: null });
  await heading('Starting the background service');
  assert.equal(await evaluate("localStorage.getItem('desktop-computer-pairing:fixture')"), null);
  await screenshot('onboarding-registration');
  connection.view.workReady = false;
  connection.view.compatibility = 'checking';
  settings.update({ runtime: { protocol: 1, managedUpdates: 1, features: [], permissions: [],
    defaults: { chat: 'claude', code: 'codex' }, providers: {
      claude: { auth: 'authenticated', allowance: 'unknown' }, codex: { auth: 'authenticated', allowance: 'unknown' },
    } } });
  await heading('Checking compatibility');
  assert.equal(await evaluate("!!document.querySelector('.mode-switcher')"), false);
  await screenshot('onboarding-compatibility');
  await evaluate('window.expireSetup()');
  await heading('Connection not confirmed');
  await screenshot('onboarding-check-again');
  await button('Check again');
  await heading('Checking compatibility');
  assert.equal(daemonSetup.starts, 2);
  assert.deepEqual(pairing.switches, []);
  await call('Emulation.setDeviceMetricsOverride', { width: 760, height: 600, deviceScaleFactor: 1, mobile: false });
  connection.view.compatibility = 'blocked';
  connection.view.message = 'Update Lucidity Build on this device to continue.';
  settings.update({});
  await heading('Update Lucidity to continue');
  await hasText('Check for Updates');
  assert.equal(await evaluate("document.querySelector('.onboarding').scrollWidth <= innerWidth"), true);
  await screenshot('onboarding-update-narrow');
  await call('Emulation.setDeviceMetricsOverride', { width: 1480, height: 960, deviceScaleFactor: 1, mobile: false });
  connection.view.workReady = true;
  delete connection.view.compatibility;
  delete connection.view.message;
  settings.update({});
  await waitFor('.mode-switcher');
  assert.equal(daemonSetup.starts, 2);

  // Start a fresh desktop against a healthy remote pairing. Recommendation should survive its absence.
  await evaluate(`localStorage.removeItem('desktop-computer-pairing:fixture')`);
  pairing.verifiedLocal = false;
  await call('Page.reload');
  await heading('Choose a computer');
  assert.equal(await evaluate(`[...document.querySelectorAll('.onboarding-options button')].every(e => !e.disabled && Math.abs(e.clientWidth - e.clientHeight) < 3)`), true);
  assert.match(await evaluate(`document.querySelector('.option-card-emphasis').innerText`), /Recommended[\s\S]*Use Studio Mac[\s\S]*Online/);
  await screenshot('onboarding-chooser');
  settings.update({ daemonConnected: false });
  await hasText('Last online');
  assert.match(await evaluate(`document.querySelector('.option-card-emphasis').innerText`), /Recommended[\s\S]*Offline/);
  await screenshot('onboarding-chooser-offline');
  await evaluate(`document.querySelector('.onboarding-options button:first-child').click()`);
  await heading('Disconnect Studio Mac?');
  await hasText('integrations using this shared API key keep access');
  await hasText('Wait for the active work to finish');
  assert.equal(await evaluate(`document.querySelector('.onboarding-actions .danger-button').disabled`), true);
  assert.notEqual(await evaluate(`getComputedStyle(document.querySelector('.onboarding-actions .danger-button')).backgroundColor`), 'rgba(0, 0, 0, 0)');
  await screenshot('onboarding-switch-confirmation');
  await button('Cancel');
  assert.deepEqual(pairing.switches, []);

  await heading('Choose a computer');
  await evaluate(`document.querySelector('.onboarding-options button:first-child').click()`);
  await heading('Disconnect Studio Mac?');
  settings.update({ computer: { ...studio, pairedAt: '2026-12-12T12:00:00.000Z' } });
  await heading('The paired computer changed');
  await button('Review connection');
  assert.deepEqual(pairing.switches, []);

  // A stale editor endpoint and matching name are insufficient to restore the old Windows pairing.
  pairing.platform = 'win32';
  connection.view.localComputerId = laptop.id;
  settings.update({ computer: laptop });
  await heading('Set up this computer');
  await hasText('It may be this PC.');
  assert.equal(daemonSetup.starts, 2);
  assert.equal(await evaluate(`document.querySelectorAll('.onboarding-options button').length`), 0);
  await button('Use this computer');
  await heading('Disconnect previous connection?');
  await hasText('couldn’t verify that the previous connection belongs to this PC');
  assert.match(await evaluate(`document.body.innerText`), /Will disconnect[\s\S]*Will connect/);
  await call('Emulation.setDeviceMetricsOverride', { width: 760, height: 680, deviceScaleFactor: 1, mobile: false });
  assert.equal(await evaluate(`document.querySelector('.onboarding').scrollWidth <= innerWidth`), true);
  await screenshot('onboarding-same-name-narrow');
  await call('Emulation.setDeviceMetricsOverride', { width: 1480, height: 960, deviceScaleFactor: 1, mobile: false });

  pairing.activeWork = false;
  await button('Refresh status');
  await until(() => evaluate(`document.querySelector('.onboarding-actions .danger-button')?.matches(':enabled')`));
  pairing.switchResult = 'checking';
  pairing.interruptSwitch = true;
  await button('Disconnect and switch');
  await heading('Checking the switch');
  assert.deepEqual(pairing.switches, [laptop.id]);
  settings.update({ computer: studio, daemonConnected: true });
  await heading('Checking the switch');
  await screenshot('onboarding-checking-switch');
  assert.equal(await evaluate(`!!document.querySelector('.mode-switcher')`), false);
  pairing.switchResult = 'connected';
  pairing.verifiedLocal = true;
  await waitFor('.mode-switcher');

  // A paired returning desktop uses Code even when the room cannot be reached at launch.
  connection.view.connected = false;
  settings.update({ computer: undefined, daemonConnected: false });
  await call('Page.reload');
  await waitFor('.mode-switcher');
  connection.view.connected = true;
  settings.update({ computer: studio, daemonConnected: true });
  await until(() => evaluate(`!document.querySelector('.onboarding')`));
  // Without a renderer acknowledgement, freshly verified local identity can restore without a prompt.
  await evaluate(`localStorage.removeItem('desktop-computer-pairing:fixture')`);
  pairing.switchResult = 'idle';
  settings.update({ computer: studio, daemonConnected: false });
  await call('Page.reload');
  await heading('Restoring your connection');
  assert.equal(daemonSetup.starts, 3);
  await screenshot('onboarding-verified-restore');
  daemonSetup.state = { available: true, running: false };
  settings.update({ computer: studio, daemonConnected: true });
  await waitFor('.mode-switcher');
  // A verified local restoration failure must have an actionable manual retry.
  await evaluate(`localStorage.removeItem('desktop-computer-pairing:fixture')`);
  pairing.switchResult = 'failed';
  pairing.message = 'Couldn’t restore the connection.';
  settings.update({ computer: studio, daemonConnected: false });
  await call('Page.reload');
  await heading('Couldn’t finish setup');
  assert.equal(daemonSetup.starts, 3);
  await screenshot('onboarding-restore-retry');
  await button('Try again');
  await until(() => daemonSetup.starts === 4);
  pairing.switchResult = 'idle';
  pairing.message = undefined;
  daemonSetup.state = { available: true, running: false };
  settings.update({ computer: studio, daemonConnected: true });
  await waitFor('.mode-switcher');
}
