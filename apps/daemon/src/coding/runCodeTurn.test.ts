import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentExecutor, ExecutorStreamEvent } from '@lucidity/runtime';
import { runCodeTurn } from './runCodeTurn.js';

function initRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-repo-'));
  const git = (args: string[]) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
  git(['init', '-q']);
  git(['config', 'user.email', 'a@b.c']);
  git(['config', 'user.name', 'test']);
  execFileSync('git', ['commit', '--allow-empty', '-qm', 'init'], { cwd: dir, stdio: 'ignore' });
  return dir;
}

/** A fake executor whose runStream emits a scripted event list per call. */
function fakeExecutor(scripts: ExecutorStreamEvent[][]): AgentExecutor & { calls: { resume?: string }[] } {
  const calls: { resume?: string }[] = [];
  return {
    name: 'fake',
    calls,
    async run() {
      throw new Error('not used');
    },
    async *runStream(input) {
      calls.push({ resume: input.resume });
      const script = scripts[calls.length - 1] ?? [];
      for (const ev of script) yield ev;
    },
  };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const UUID = '00000000-0000-7000-8000-000000000000';

test('self-heal: a resumed turn that yields nothing retries fresh (no resume) in the same worktree', async () => {
  const repo = initRepo();
  const baseDir = mkdtempSync(join(tmpdir(), 'lucid-wtbase-'));
  try {
    // Call 1 (resume set): nothing — the dead-session signal. Call 2 (fresh): a done.
    const executor = fakeExecutor([[], [{ type: 'done', text: 'healed', sessionId: 'new-sid' }]]);
    const sent: any[] = [];
    await runCodeTurn(
      { id: UUID, repoId: 'osm', prompt: 'hi', resume: 'dead-session-id' },
      { repos: [{ id: 'osm', path: repo } as any], executor, send: (o) => sent.push(o), baseDir },
    );

    assert.equal(executor.calls.length, 2, 'retried once');
    assert.equal(executor.calls[0]?.resume, 'dead-session-id', 'first attempt used the resume id');
    assert.equal(executor.calls[1]?.resume, undefined, 'retry dropped the dead resume id');
    const done = sent.find((m) => m.type === 'done');
    assert.equal(done?.text, 'healed', 'the fresh retry reached the phone');
    assert.equal(done?.sessionId, 'new-sid', 'a fresh session id is surfaced to resume from next time');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('no self-heal loop: a resumed turn that DOES respond runs exactly once', async () => {
  const repo = initRepo();
  const baseDir = mkdtempSync(join(tmpdir(), 'lucid-wtbase-'));
  try {
    const executor = fakeExecutor([[{ type: 'done', text: 'remembered', sessionId: 'sid' }]]);
    const sent: any[] = [];
    await runCodeTurn(
      { id: UUID, repoId: 'osm', prompt: 'hi', resume: 'good-session-id' },
      { repos: [{ id: 'osm', path: repo } as any], executor, send: (o) => sent.push(o), baseDir },
    );
    assert.equal(executor.calls.length, 1, 'no retry when the resume worked');
    assert.equal(sent.find((m) => m.type === 'done')?.text, 'remembered');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

/** An executor whose runStream trickles events with a delay between each, modelling a
 *  long coding turn that keeps producing output. */
function tricklingExecutor(events: ExecutorStreamEvent[], gapMs: number): AgentExecutor {
  return {
    name: 'trickle',
    async run() {
      throw new Error('not used');
    },
    async *runStream(input) {
      for (const ev of events) {
        if (input.signal?.aborted) return;
        await sleep(gapMs);
        yield ev;
      }
    },
  };
}

test('a long turn that keeps streaming past the old 120s bound is NOT aborted', async () => {
  const repo = initRepo();
  const baseDir = mkdtempSync(join(tmpdir(), 'lucid-wtbase-'));
  try {
    // Six events at 30ms gaps = ~180ms total, well past the 40ms idle window. Because
    // each event resets the idle deadline, none of them is capped — the whole-turn
    // wall-clock cap that caused the bug would instead have killed it. (No `resume`, so
    // this exercises the fresh path.)
    const events: ExecutorStreamEvent[] = [
      { type: 'delta', text: 'plan ' },
      { type: 'tool_call', name: 'Read', phase: 'start' },
      { type: 'delta', text: 'edit ' },
      { type: 'tool_call', name: 'Edit', phase: 'start' },
      { type: 'delta', text: 'done ' },
      { type: 'done', text: 'finished', sessionId: 'sid' },
    ];
    const sent: any[] = [];
    await runCodeTurn(
      { id: UUID, repoId: 'osm', prompt: 'big refactor' },
      {
        repos: [{ id: 'osm', path: repo } as any],
        executor: tricklingExecutor(events, 30),
        send: (o) => sent.push(o),
        baseDir,
        idleMs: 40,
        firstOutputDeadlineMs: 40,
      },
    );
    assert.equal(sent.find((m) => m.type === 'done')?.text, 'finished', 'the turn completed');
    assert.equal(sent.filter((m) => m.type === 'delta').length, 3, 'all deltas streamed');
    assert.equal(sent.find((m) => m.type === 'error'), undefined, 'no error frame — never aborted mid-stream');
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('an AbortError from the executor never reaches the phone as an error frame', async () => {
  const repo = initRepo();
  const baseDir = mkdtempSync(join(tmpdir(), 'lucid-wtbase-'));
  try {
    // Models the executor's own wall-clock timer firing: it streams a bit, then the
    // killed `claude -p` throws the literal "The operation was aborted" — an abort our
    // idle deadline did NOT initiate. It must still never surface to the phone.
    const executor: AgentExecutor = {
      name: 'aborts',
      async run() {
        throw new Error('not used');
      },
      async *runStream() {
        yield { type: 'delta', text: 'working ' } as ExecutorStreamEvent;
        throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
      },
    };
    const sent: any[] = [];
    await runCodeTurn(
      { id: UUID, repoId: 'osm', prompt: 'hi' },
      { repos: [{ id: 'osm', path: repo } as any], executor, send: (o) => sent.push(o), baseDir },
    );
    const errorFrame = sent.find((m) => m.type === 'error');
    assert.equal(errorFrame, undefined, 'the AbortError was swallowed, not sent as an error frame');
    assert.equal(
      sent.some((m) => JSON.stringify(m).includes('The operation was aborted')),
      false,
      'the literal abort text never reached the phone',
    );
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(baseDir, { recursive: true, force: true });
  }
});
