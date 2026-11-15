import test from 'node:test';
import assert from 'node:assert/strict';
import { updateServicePlan } from './servicePlan.js';

const options = { platform: 'darwin', home: '/Users/Test & Example', node: '/node/bin/node',
  supervisorEntry: '/runtime/dist/updateService.js', configPath: '/private/config.json', logs: '/private/logs', uid: 501 };
test('launchd starts the pinned supervisor without a shell and leaves draining children alive on parent loss', () => {
  const plan = updateServicePlan(options);
  assert.match(plan.contents, /Test &amp; Example/);
  assert.match(plan.contents, /<key>AbandonProcessGroup<\/key><true\/>/);
  assert.match(plan.contents, /<string>\/node\/bin\/node<\/string><string>\/runtime\/dist\/updateService.js<\/string>/);
  assert.deepEqual(plan.start.args, ['bootstrap', 'gui/501', plan.path]);
  assert.equal(plan.start.args.includes('-k'), false);
});
test('systemd sends shutdown to the supervisor and cannot force-kill active child work', () => {
  const plan = updateServicePlan({ ...options, platform: 'linux', configPath: '/home/space %n $VALUE/config.json' });
  assert.match(plan.contents, /KillMode=mixed\nSendSIGKILL=no/);
  assert.match(plan.contents, /"\/home\/space %%n \$\$VALUE\/config.json"/);
  assert.deepEqual(plan.start.args, ['--user', 'enable', '--now', 'lucidity-updater.service']);
});
test('invalid paths and unsupported OS service managers cannot produce install commands', () => {
  assert.throws(() => updateServicePlan({ ...options, configPath: '/tmp/config\nExecStart=/bin/evil' }), /single-line/);
  assert.throws(() => updateServicePlan({ ...options, node: 'node' }), /absolute/);
  assert.throws(() => updateServicePlan({ ...options, uid: 0 }), /signed-in/);
  assert.throws(() => updateServicePlan({ ...options, platform: 'freebsd' }), /updates run/);
});
