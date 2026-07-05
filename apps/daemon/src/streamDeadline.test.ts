import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consumeResumed } from './streamDeadline.js';

/** An AbortError shaped like what a real aborted stream throws. */
function abortError(): Error {
  return Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
}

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
