import { test } from 'node:test';
import assert from 'node:assert/strict';
import { submitBeta } from './release-beta-ci.mjs';

test('refuses an active beta release before submitting another', () => {
  const commands = [];
  const run = (_, args) => {
    commands.push(args);
    return JSON.stringify(args.includes('IN_PROGRESS') ? [{ id: 'active-release' }] : []);
  };
  assert.throws(() => submitBeta('ios', run, () => {}), /active-release is IN_PROGRESS/);
  assert.equal(commands.some((args) => args.includes('workflow:run')), false);
});

test('submits the chosen platform without waiting and retains the EAS URL', () => {
  const commands = [];
  const result = submitBeta('android', (_, args) => {
    commands.push(args);
    return JSON.stringify(args.includes('workflow:run') ? { id: 'new-release', url: 'https://expo.dev/run' } : []);
  }, () => {});
  assert.equal(commands.length, 5);
  const submission = commands.at(-1);
  assert.ok(submission.includes('--no-wait'));
  assert.ok(submission.includes('platform=android'));
  assert.ok(!submission.includes('--wait'));
  assert.equal(result.url, 'https://expo.dev/run');
});

test('fails closed when status lookup fails or returns an invalid shape', () => {
  assert.throws(() => submitBeta('all', () => { throw new Error('EAS unavailable'); }, () => {}), /EAS unavailable/);
  assert.throws(() => submitBeta('all', () => '{}', () => {}), /unexpected run list/);
  assert.throws(() => submitBeta('macos', () => assert.fail('must not call EAS')), /Choose/);
});

test('failed prerelease approval prevents EAS submission', () => {
  assert.throws(() => submitBeta('all', () => assert.fail('must not call EAS'), () => { throw new Error('No passing receipt'); }), /receipt/);
});
