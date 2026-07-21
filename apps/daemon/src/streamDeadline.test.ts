import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consumeResumed, isAbortError } from './streamDeadline.js';

/** An AbortError shaped like what a real aborted stream throws. */
function abortError(): Error {
  return Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A stream that never yields and rejects with an AbortError once its signal fires —
 *  models a dead `--resume` handle that hangs until the deadline aborts it. */
function hangingStream(signal: AbortSignal | undefined): AsyncIterable<string> {
  return (async function* () {
    await new Promise<void>((_, reject) => {
      if (signal?.aborted) return reject(abortError());
      signal?.addEventListener('abort', () => reject(abortError()), { once: true });
    });
    yield 'unreachable';
  })();
}

test('a resumed run that yields before the deadline returns true and streams every event', async () => {
  const seen: string[] = [];
  async function* quick(): AsyncIterable<string> {
    yield 'a';
    yield 'b';
  }
  const sawOutput = await consumeResumed(() => quick(), (e) => void seen.push(e), {
    signal: undefined,
    deadlineMs: 10_000,
  });
  assert.equal(sawOutput, true);
  assert.deepEqual(seen, ['a', 'b']);
});

test('a hung resume is aborted by the deadline and reported empty (not thrown)', async () => {
  // The core regression: the deadline abort makes the stream THROW; consumeResumed must
  // swallow it and return false so the caller self-heals, rather than surfacing
  // "The operation was aborted" to the user.
  const sawOutput = await consumeResumed((sig) => hangingStream(sig), () => {}, {
    signal: undefined,
    deadlineMs: 20,
  });
  assert.equal(sawOutput, false);
});

test('a user cancel aborts the attempt and is reported empty (not thrown)', async () => {
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 20);
  const sawOutput = await consumeResumed((sig) => hangingStream(sig), () => {}, {
    signal: ac.signal,
    deadlineMs: 10_000,
  });
  assert.equal(sawOutput, false);
});

test('a genuine (non-abort) error propagates', async () => {
  async function* boom(): AsyncIterable<string> {
    throw new Error('boom');
    yield 'unreachable';
  }
  await assert.rejects(
    () => consumeResumed(() => boom(), () => {}, { signal: undefined, deadlineMs: 10_000 }),
    /boom/,
  );
});

test('recoverErrors: a resume that ERRORS before any output is reported empty (retry fresh), not thrown', async () => {
  // The dead-handle case that used to surface as error_during_execution: `claude --resume`
  // errors out ("No conversation found") because the session was pruned or created under a
  // different cwd — a throw before a single event. On a resumed attempt that's a dead handle,
  // not a real failure, so consumeResumed swallows it and returns false → the caller retries fresh.
  async function* deadHandle(): AsyncIterable<string> {
    throw new Error('No conversation found with session ID: x');
    yield 'unreachable';
  }
  const sawOutput = await consumeResumed(() => deadHandle(), () => {}, {
    signal: undefined,
    deadlineMs: 10_000,
    recoverErrors: true,
  });
  assert.equal(sawOutput, false);
});

test('recoverErrors: an error AFTER output began still propagates (never silently restart a streamed turn)', async () => {
  const seen: string[] = [];
  async function* streamThenBoom(): AsyncIterable<string> {
    yield 'a';
    throw new Error('mid-stream boom');
  }
  await assert.rejects(
    () =>
      consumeResumed(() => streamThenBoom(), (e) => void seen.push(e), {
        signal: undefined,
        deadlineMs: 10_000,
        recoverErrors: true,
      }),
    /mid-stream boom/,
  );
  assert.deepEqual(seen, ['a'], 'the streamed event was delivered before the throw propagated');
});

test('idle deadline: a run that keeps streaming past the window is NOT aborted', async () => {
  // The core code-turn regression: events spaced under `idleMs` keep resetting the
  // deadline, so the TOTAL runtime (here ~180ms) far exceeds a single window (40ms)
  // — a whole-turn cap would have killed it, an idle deadline must not.
  const seen: string[] = [];
  async function* trickle(sig: AbortSignal | undefined): AsyncIterable<string> {
    for (let i = 0; i < 6; i++) {
      if (sig?.aborted) throw abortError();
      await sleep(30);
      yield String(i);
    }
  }
  const sawOutput = await consumeResumed((sig) => trickle(sig), (e) => void seen.push(e), {
    signal: undefined,
    deadlineMs: 40,
    idleMs: 40,
  });
  assert.equal(sawOutput, true);
  assert.deepEqual(seen, ['0', '1', '2', '3', '4', '5'], 'every event streamed; none capped');
});

test('idle deadline: a stream that streams then goes silent is aborted and swallowed (not thrown)', async () => {
  // One event, then silence forever. The idle deadline fires, aborts the attempt, and
  // the resulting AbortError is swallowed — sawOutput stays true (it did stream), so a
  // caller treats it as "ran, then ended" rather than a dead handle to retry.
  const seen: string[] = [];
  function oneThenHang(sig: AbortSignal | undefined): AsyncIterable<string> {
    return (async function* () {
      yield 'a';
      await new Promise<void>((_, reject) => {
        if (sig?.aborted) return reject(abortError());
        sig?.addEventListener('abort', () => reject(abortError()), { once: true });
      });
      yield 'unreachable';
    })();
  }
  const sawOutput = await consumeResumed((sig) => oneThenHang(sig), (e) => void seen.push(e), {
    signal: undefined,
    deadlineMs: 10_000,
    idleMs: 20,
  });
  assert.equal(sawOutput, true);
  assert.deepEqual(seen, ['a']);
});

test('isAbortError recognises the literal spawn-abort error, not ordinary errors', () => {
  assert.equal(isAbortError(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })), true);
  assert.equal(isAbortError(new Error('The operation was aborted')), true, 'matches by message even if unnamed');
  assert.equal(isAbortError(Object.assign(new Error('boom'), { name: 'AbortError' })), true, 'matches by name');
  assert.equal(isAbortError(new Error('Claude Code exited with code 1')), false);
  assert.equal(isAbortError('The operation was aborted'), false, 'non-Error values are not abort errors');
});
