import test from 'node:test';
import assert from 'node:assert/strict';
import { assertLinuxUpdaterAbsent } from './linuxServiceInspection.js';

const absent = 'Id=lucidity-updater.service\nLoadState=not-found\nActiveState=inactive\nSubState=dead\n';

test('Linux installation requires an exact absent unit, with either show exit convention', async () => {
  await assertLinuxUpdaterAbsent(async (command, args) => {
    assert.equal(command, '/usr/bin/systemctl');
    assert.deepEqual(args, ['--user', 'show', 'lucidity-updater.service',
      '--property=Id,LoadState,ActiveState,SubState', '--no-pager']);
    return { stdout: absent.split('\n').filter(Boolean).reverse().join('\r\n') };
  });
  await assertLinuxUpdaterAbsent(async () => { throw Object.assign(Error('no such unit'), { code: 4, stdout: absent }); });
});

test('Linux installation rejects idle, masked, starting and failed units plus incomplete inspection', async () => {
  for (const output of ['', absent.replace('not-found', 'loaded'), absent.replace('not-found', 'masked'),
    absent.replace('inactive', 'activating'), absent.replace('inactive', 'failed'),
    absent.replace('SubState=dead\n', ''), absent.replace('lucidity-updater', 'another'),
    absent + 'LoadState=loaded\n'])
    await assert.rejects(assertLinuxUpdaterAbsent(async () => ({ stdout: output })), /confirm.*absent/);
});

test('Linux installation preserves permission, bus, timeout and executable inspection failures', async () => {
  for (const failure of [Object.assign(Error('access denied'), { code: 1, stdout: absent }),
    Object.assign(Error('bus unavailable'), { code: 4, stdout: '' }),
    Object.assign(Error('missing systemctl'), { code: 'ENOENT' }),
    Object.assign(Error('timed out'), { killed: true })])
    await assert.rejects(assertLinuxUpdaterAbsent(async () => { throw failure; }));
});
