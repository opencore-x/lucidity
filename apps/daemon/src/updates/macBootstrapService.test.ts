import test from 'node:test';
import assert from 'node:assert/strict';
import { assertMacJobsAbsent } from './macBootstrapService.js';

const labels = ['my.lucidity.updater', 'my.lucidity.daemon'];
const absent = (label: string, code: number | string = 113) => Object.assign(Error('launchctl failed'), {
  code, stderr: `Bad request.\nCould not find service "${label}" in domain for user gui: 501`,
});

test('Mac migration checks both identities and rejects loaded jobs even when not running', async () => {
  const seen: string[] = [];
  await assertMacJobsAbsent(501, undefined, async (command, args) => {
    assert.equal(command, '/bin/launchctl'); assert.equal(args[0], 'print');
    const label = args[1]!.split('/').at(-1)!; seen.push(label); throw absent(label);
  });
  assert.deepEqual(seen, labels);
  for (const loaded of labels) await assert.rejects(assertMacJobsAbsent(501, undefined, async (_command, args) => {
    const label = args[1]!.split('/').at(-1)!;
    if (label !== loaded) throw absent(label);
    return 'state = not running\nlast exit code = 0';
  }), /unload/);
});

test('Mac migration fails closed on unexpected launchctl errors and malformed identities', async () => {
  for (const error of [absent(labels[0]!, 5), absent(labels[0]!, 'ENOENT'), absent('my.lucidity.daemon'),
    Object.assign(absent(labels[0]!), { stderr: absent(labels[0]!).stderr + '0' }),
    Object.assign(Error('Permission denied'), { code: 113, stderr: 'Operation not permitted' })])
    await assert.rejects(assertMacJobsAbsent(501, [labels[0]!], async () => { throw error; }), e => e === error);
  for (const [uid, names] of [[0, labels], [NaN, labels], [501, []], [501, ['unrelated.service']]] as Array<[number, string[]]>)
    await assert.rejects(assertMacJobsAbsent(uid, names, async () => assert.fail('Invalid identity executed')), /identities/);
});
