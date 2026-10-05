import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { withRequestTimeout } from './request-timeout';

// Use the very same signal implementation React Native installs on the device.
const requireNative = createRequire(require.resolve('react-native/package.json'));
const { AbortController: NativeAbortController, AbortSignal: NativeAbortSignal } = requireNative(
  'abort-controller/dist/abort-controller'
);

test('requests run on React Native without modern AbortSignal methods', async (t) => {
  const original = globalThis.AbortController;
  globalThis.AbortController = NativeAbortController;
  t.after(() => {
    globalThis.AbortController = original;
  });
  assert.equal(NativeAbortSignal.any, undefined);
  assert.equal(NativeAbortSignal.timeout, undefined);
  const controller = new AbortController();
  assert.equal(controller.signal.throwIfAborted, undefined);
  const result = await withRequestTimeout(controller.signal, async (signal) => {
    assert.equal(signal.aborted, false);
    return { name: 'vacation' };
  });
  assert.deepEqual(result, { name: 'vacation' });
});

test('sign-out cancels an in-flight request and an already cancelled request never starts', async (t) => {
  const original = globalThis.AbortController;
  globalThis.AbortController = NativeAbortController;
  t.after(() => {
    globalThis.AbortController = original;
  });
  const controller = new AbortController();
  const pending = withRequestTimeout(
    controller.signal,
    (signal) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('cancelled')));
      })
  );
  controller.abort();
  await assert.rejects(pending, /cancelled/);
  await assert.rejects(
    withRequestTimeout(controller.signal, async () => {
      assert.fail('must not start a cancelled request');
    }),
    /cancelled/
  );
});

test('a stalled request times out using the native controller and success removes its timer', async (t) => {
  const original = globalThis.AbortController;
  globalThis.AbortController = NativeAbortController;
  t.after(() => {
    globalThis.AbortController = original;
  });
  const controller = new AbortController();
  await assert.rejects(
    withRequestTimeout(
      controller.signal,
      (signal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('timed out')));
        }),
      5
    ),
    /timed out/
  );
  let successfulSignal!: AbortSignal;
  await withRequestTimeout(
    controller.signal,
    async (signal) => {
      successfulSignal = signal;
    },
    5
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  controller.abort();
  assert.equal(successfulSignal.aborted, false);
});

test('timeout also releases a request stalled before fetch or while decoding a response', async () => {
  const session = new AbortController();
  let requestSignal: AbortSignal | undefined;
  await assert.rejects(withRequestTimeout(session.signal, (signal) => {
    requestSignal = signal;
    return new Promise<never>(() => {});
  }, 5), {name: 'AbortError'});
  assert.equal(requestSignal?.aborted, true);
});

test('account cancellation releases a stalled operation immediately', async () => {
  const session = new AbortController();
  const request = withRequestTimeout(session.signal, () => new Promise<never>(() => {}), 60_000);
  session.abort();
  await assert.rejects(request, {name: 'AbortError'});
});
