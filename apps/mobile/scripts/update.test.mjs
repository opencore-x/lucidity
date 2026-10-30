import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publishUpdates, updatePlan } from './update.mjs';

test('beta updates export each platform with the matching native storage configuration', () => {
  const plan = updatePlan('beta', 'all', 'Chat improvements');
  assert.deepEqual(plan.map((update) => update.platform), ['ios', 'android']);
  assert.equal(plan[0].env.LUCIDITY_ICLOUD_VAULT, '1');
  assert.equal(plan[1].env.LUCIDITY_ICLOUD_VAULT, '0');
  for (const update of plan) {
    assert.equal(update.env.APP_ENV, 'production');
    assert.equal(update.env.LUCIDITY_UPDATE_CHANNEL, 'beta');
    assert.equal(update.args[update.args.indexOf('--environment') + 1], 'production');
    assert.equal(update.args[update.args.indexOf('--channel') + 1], 'beta');
    assert.equal(update.args[update.args.indexOf('--platform') + 1], update.platform);
  }
});

test('production and single-platform updates keep their own channel and configuration', () => {
  for (const platform of ['ios', 'android']) {
    const plan = updatePlan('production', platform, 'Production fix');
    assert.equal(plan.length, 1);
    assert.equal(plan[0].env.LUCIDITY_UPDATE_CHANNEL, 'production');
    assert.equal(plan[0].env.LUCIDITY_ICLOUD_VAULT, platform === 'ios' ? '1' : '0');
  }
});

test('invalid release arguments fail before an update can be published', () => {
  assert.throws(() => updatePlan('betta', 'all', 'Fix'), /Channel/);
  assert.throws(() => updatePlan('beta', 'web', 'Fix'), /Platform/);
  assert.throws(() => updatePlan('beta', 'ios', '  '), /message/);
});

test('dirty source prevents all publishing', () => {
  let calls = 0;
  assert.throws(() => publishUpdates(updatePlan('beta', 'all', 'Fix'), (command) => {
    calls++;
    assert.equal(command, 'git');
    throw new Error('Uncommitted source');
  }), /Uncommitted/);
  assert.equal(calls, 1);
});

test('a failed platform publication stops the release and preserves arguments without shell expansion', () => {
  const message = 'Fix `chat` and $(drafts)';
  let calls = 0;
  assert.throws(() => publishUpdates(updatePlan('beta', 'all', message), (command, args, options) => {
    if (++calls === 1) return;
    assert.equal(args[args.indexOf('--message') + 1], message);
    assert.equal(options.env.LUCIDITY_ICLOUD_VAULT, '1');
    throw new Error('Upload failed');
  }, () => {}, () => {}), /Upload failed/);
  assert.equal(calls, 2);
});

test('failed prerelease and incompatible native builds prevent every OTA upload', () => {
  const plan = updatePlan('beta', 'all', 'Fix');
  let calls = 0;
  const run = () => { calls++; };
  assert.throws(() => publishUpdates(plan, run, () => { throw new Error('Keyboard regression'); }, () => assert.fail()), /Keyboard/);
  assert.equal(calls, 1);
  calls = 0;
  assert.throws(() => publishUpdates(plan, run, () => {}, () => { throw new Error('Native mismatch'); }), /Native/);
  assert.equal(calls, 1);
});
