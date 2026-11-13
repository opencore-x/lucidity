import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as pty from 'node-pty';
import { prepareTerminalHelper, WorkspaceTerminals } from './terminals.js';
import { WorkAdmission } from '../updates/admission.js';

test('terminal cursor recovers bounded output without spawning or replaying input', async () => {
  const processes: { writes: string[]; data?: (data: string) => void; exit?: (event: { exitCode: number }) => void; killed: boolean }[] = [];
  const terminals = new WorkspaceTerminals({ spawn: () => {
    const entry: typeof processes[number] = { writes: [], killed: false }; processes.push(entry);
    return { onData: (callback: (data: string) => void) => { entry.data = callback; }, onExit: (callback: (event: { exitCode: number }) => void) => { entry.exit = callback; },
      write: (text: string) => entry.writes.push(text), resize: () => {}, kill: () => { entry.killed = true; } } as unknown as pty.IPty;
  } });
  try {
    assert.equal(terminals.read('workspace', 'shell').running, false);
    assert.equal(processes.length, 0, 'viewing output cannot create a shell');
    const first = await terminals.open('workspace', '/fixture', 80, 24, 'shell');
    processes[0]!.data!('before');
    const page = terminals.read('workspace', 'shell', first.generation, first.cursor);
    assert.equal(page.output, 'before'); assert.equal(page.reset, false);
    processes[0]!.data!(' after disconnect');
    const resumed = terminals.read('workspace', 'shell', page.generation, page.cursor);
    assert.equal(resumed.output, ' after disconnect'); assert.equal(processes.length, 1);
    terminals.write('workspace', 'shell', first.generation, 'echo once\r');
    assert.deepEqual(processes[0]!.writes, ['echo once\r']);
    processes[0]!.data!('x'.repeat(300_000));
    const truncated = terminals.read('workspace', 'shell', first.generation, first.cursor);
    assert.equal(truncated.output.length, 64_000); assert.equal(truncated.reset, true); assert.equal(truncated.truncated, true);
    await assert.rejects(terminals.restart('workspace', '/fixture', 80, 24), /already running/);
    processes[0]!.exit!({ exitCode: 0 });
    const restarted = await terminals.restart('workspace', '/fixture', 80, 24);
    assert.notEqual(restarted.generation, first.generation);
    assert.throws(() => terminals.write('workspace', 'shell', first.generation, 'stale input'), /changed or exited/);
    assert.equal(processes[1]!.writes.length, 0);
  } finally { terminals.close(); }
  assert.equal(processes[1]!.killed, true);
});

test('real host PTY remains available when a view detaches and reports its exit', { timeout: 10000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'lucidity-pty-'));
  await prepareTerminalHelper();
  const terminals = new WorkspaceTerminals({ shell: process.platform === 'win32' ? undefined : '/bin/sh',
    spawn: (shell, _args, options) => pty.spawn(shell, process.platform === 'win32' ? ['-NoProfile'] : [], options),
  });
  try {
    const opened = await terminals.open('fixture', root, 80, 24, 'shell');
    terminals.write('fixture', 'shell', opened.generation, 'echo LUCIDITY_PTY_FIXTURE\r');
    let output = terminals.read('fixture', 'shell');
    for (let i = 0; i < 100 && !output.output.includes('LUCIDITY_PTY_FIXTURE'); i++) {
      await new Promise((resolve) => setTimeout(resolve, 20)); output = terminals.read('fixture', 'shell');
    }
    assert.match(output.output, /LUCIDITY_PTY_FIXTURE/);
    const reattached = await terminals.open('fixture', root, 100, 30, 'shell');
    assert.equal(reattached.generation, opened.generation);
    terminals.write('fixture', 'shell', opened.generation, 'exit\r');
    for (let i = 0; i < 100 && terminals.read('fixture', 'shell').running; i++) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(terminals.read('fixture', 'shell').running, false);
    assert.equal(terminals.read('fixture', 'shell').exitCode, 0);
  } finally { terminals.close(); await rm(root, { recursive: true, force: true }); }
});

test('Windows default terminal runs without PowerShell in PATH', { skip: process.platform !== 'win32', timeout: 10000 }, async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'lucidity-pty-path-'));
  const previousPath = process.env.PATH;
  const terminals = new WorkspaceTerminals();
  try {
    process.env.PATH = '';
    await terminals.run('fixture', root, "Write-Output 'LUCIDITY_ABSOLUTE_SHELL'");
    for (let i = 0; i < 100 && terminals.read('fixture', 'run').running; i++) await new Promise(resolve => setTimeout(resolve, 50));
    const result = terminals.read('fixture', 'run');
    assert.equal(result.running, false);
    assert.equal(result.exitCode, 0);
    assert.match(result.output, /LUCIDITY_ABSOLUTE_SHELL/);
  } finally {
    if (previousPath === undefined) delete process.env.PATH; else process.env.PATH = previousPath;
    terminals.close(); await rm(root, { recursive: true, force: true });
  }
});

test('managed updates wait for terminal exit and cannot start another shell while paused', async () => {
  const admission = new WorkAdmission(); admission.resume();
  let exit: ((event: { exitCode: number }) => void) | undefined;
  const terminals = new WorkspaceTerminals({ admission, spawn: () => ({
    onData: () => {}, onExit: (callback: typeof exit) => { exit = callback; },
    write: () => exit?.({ exitCode: 0 }), resize: () => {}, kill: () => exit?.({ exitCode: 0 }),
  } as unknown as pty.IPty) });
  try {
    const opened = await terminals.open('one', '/fixture', 80, 24, 'shell');
    assert.equal(admission.activeCount, 1);
    let done = false; const paused = admission.pause().then(() => { done = true; });
    await Promise.resolve(); assert.equal(done, false);
    await assert.rejects(terminals.open('two', '/fixture', 80, 24, 'shell'), /paused/);
    assert.equal(terminals.read('one', 'shell').running, true);
    terminals.write('one', 'shell', opened.generation, 'exit\r');
    await paused; assert.equal(admission.activeCount, 0);
  } finally { terminals.close(); }
});

test('an already-exited process cannot prevent other terminals from closing', async () => {
  const admission = new WorkAdmission(); admission.resume();
  let spawned = 0, killed = 0;
  const terminals = new WorkspaceTerminals({ admission, spawn: () => {
    const first = spawned++ === 0;
    return { onData() {}, onExit() {}, kill() { killed++; if (first) throw new Error('Already exited'); } } as unknown as pty.IPty;
  } });
  await terminals.open('first', '/fixture', 80, 24, 'shell');
  await terminals.open('second', '/fixture', 80, 24, 'shell');
  terminals.close(); await admission.pause();
  assert.equal(killed, 2); assert.equal(admission.activeCount, 0);
});
