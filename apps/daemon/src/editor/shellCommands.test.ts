import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { RuntimeStore } from '../runtimeStore.js';
import { WorkAdmission } from '../updates/admission.js';
import { ShellCommands } from './shellCommands.js';

const quote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
const node = (s: string) => `${quote(process.execPath)} -e ${quote(s)}`;
async function until(check: () => boolean) {
  for (let i = 0; i < 800; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.fail('Shell command did not settle');
}
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'lucidity-shell-'));
  const store = new RuntimeStore(path.join(root, 'runtime.sqlite'));
  const admission = new WorkAdmission(); admission.resume();
  const shell = new ShellCommands(store, admission);
  return { root, store, shell, admission, close: async () => { shell.close(); store.close(); await rm(root, { recursive: true, force: true }); } };
}

test('direct commands stream stdout/stderr in the selected cwd, persist and never replay a receipt', { skip: process.platform === 'win32' }, async () => {
  const f = await fixture();
  try {
    const id = uuidv7(), command = node("require('node:fs').appendFileSync('marker', 'x'); console.log(process.cwd()); console.error('stderr'); setTimeout(() => console.log('last'), 150)");
    f.shell.start('one', f.root, '0', id, command);
    f.shell.start('one', f.root, '0', id, command);
    assert.throws(() => f.shell.start('one', f.root, '0', uuidv7(), 'echo duplicate'), /current shell/);
    await until(() => f.shell.list('one', '0')[0]?.output.includes('stderr') ?? false);
    await until(() => !f.shell.hasRunning('one'));
    const result = f.shell.list('one', '0')[0]!;
    assert.equal(result.state, 'done'); assert.equal(result.exitCode, 0);
    assert.ok(result.output.includes(f.root) || result.output.includes(`/private${f.root}`));
    assert.match(result.output, /stderr/); assert.match(result.output, /last/);
    f.shell.start('one', f.root, '0', id, command);
    assert.equal(await readFile(path.join(f.root, 'marker'), 'utf8'), 'x');
    assert.throws(() => f.shell.start('one', f.root, '0', id, 'other'), /different input/);
    f.shell.close();
    const reopened = new ShellCommands(f.store);
    assert.deepEqual(reopened.list('one', '0'), [result]);
    assert.deepEqual(reopened.list('other', '0'), []);
    assert.deepEqual(reopened.list('one', 'new-conversation'), []);
    reopened.close();
  } finally { await f.close(); }
});

test('output is bounded, nonzero exits are retained and admission blocks new commands', { skip: process.platform === 'win32' }, async () => {
  const f = await fixture();
  try {
    f.shell.start('one', f.root, '0', uuidv7(), node("process.stdout.write('x'.repeat(50000)); process.exitCode = 7"));
    await until(() => !f.shell.hasRunning('one'));
    const result = f.shell.list('one', '0')[0]!;
    assert.equal(result.output.length, 16000); assert.equal(result.truncated, true);
    assert.equal(result.exitCode, 7); assert.equal(result.state, 'failed');
    await f.admission.pause();
    assert.throws(() => f.shell.start('one', f.root, '0', uuidv7(), 'echo denied'), /paused/);
  } finally { await f.close(); }
});

test('Stop is scoped and kills a stubborn process group, releasing update admission', { skip: process.platform === 'win32' }, async () => {
  const f = await fixture();
  try {
    const id = uuidv7();
    f.shell.start('one', f.root, '0', id, node("process.on('SIGTERM', () => {}); console.log('ready'); setInterval(() => {}, 1000)"));
    await until(() => f.shell.list('one', '0')[0]?.output.includes('ready') ?? false);
    f.shell.stop('other', id); assert.equal(f.shell.list('one', '0')[0]!.state, 'running');
    const drained = f.admission.pause();
    f.shell.stop('one', id);
    assert.equal(f.shell.list('one', '0')[0]!.state, 'stopping');
    await until(() => !f.shell.hasRunning('one')); await drained;
    assert.equal(f.shell.list('one', '0')[0]!.state, 'cancelled');
    assert.equal(f.admission.activeCount, 0);
  } finally { await f.close(); }
});

test('an interrupted receipt after a restart is never silently executed again', async () => {
  const f = await fixture();
  try {
    const id = uuidv7();
    f.store.set('editor-shell:one', id, { id, command: 'never execute', cwd: f.root, revision: '0', output: 'partial', state: 'running', startedAt: 1, truncated: false });
    assert.equal(f.shell.list('one', '0')[0]!.state, 'interrupted');
    assert.equal(f.shell.start('one', f.root, '0', id, 'never execute').state, 'interrupted');
    assert.equal(f.shell.hasRunning('one'), false);
  } finally { await f.close(); }
});

test('exact lookup finds receipts beyond display history and fails closed for changed scope or input', async () => {
  const f = await fixture();
  try {
    const id = uuidv7();
    f.store.set('editor-shell-owners', id, 'one');
    f.store.set('editor-shell:one', id, { id, command: 'never execute', cwd: f.root, revision: '0', output: '', state: 'running', startedAt: 1, truncated: false });
    for (let i = 0; i < 21; i++) {
      const other = uuidv7();
      f.store.set('editor-shell:one', other, { id: other, command: 'later', cwd: f.root, revision: '0', output: '', state: 'done', startedAt: i + 2, truncated: false });
    }
    assert.equal(f.shell.list('one', '0').some(record => record.id === id), false);
    const receipt = f.shell.receipt('one', f.root, '0', id, 'never execute');
    assert.equal(receipt.state, 'recorded');
    if (receipt.state === 'recorded') assert.equal(receipt.command.state, 'interrupted');
    assert.equal(f.shell.start('one', f.root, '0', id, 'never execute').state, 'interrupted');
    for (const args of [ ['other', f.root, '0', id, 'never execute'], ['one', f.root, 'changed', id, 'never execute'],
      ['one', f.root + '/other', '0', id, 'never execute'], ['one', f.root, '0', id, 'changed'] ])
      assert.equal(f.shell.receipt(...args as [string, string, string, string, string]).state, 'conflict');
    assert.throws(() => f.shell.start('other', f.root, '0', id, 'never execute'), /another workspace/);
    assert.equal(f.shell.receipt('one', f.root, '0', uuidv7(), 'new command').state, 'missing');
    assert.equal(f.shell.hasRunning('one'), false);
  } finally { await f.close(); }
});
