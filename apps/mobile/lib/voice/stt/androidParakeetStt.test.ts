import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AndroidParakeetStt, type AndroidParakeetNative } from './androidParakeetStt';
import type { ParakeetSttAndroidModuleEvents as Events } from '../../../modules/parakeet-stt-android/src/ParakeetSttAndroid.types';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function fake() {
  const listeners = new Map<keyof Events, Set<(event: any) => void>>();
  let starts: number[] = [];
  const module: AndroidParakeetNative = {
    isInstalled: async () => true,
    prepare: async () => {},
    start: async (id) => {
      starts.push(id);
    },
    stop: async () => 'The last word.',
    abort: async () => {},
    dispose: async () => {},
    addListener: (event, callback) => {
      const set = listeners.get(event) ?? new Set();
      listeners.set(event, set);
      set.add(callback);
      return {
        remove: () => {
          set.delete(callback);
        },
      };
    },
  };
  return {
    module,
    starts,
    listeners,
    emit: (name: keyof Events, event: any) => listeners.get(name)?.forEach((fn) => fn(event)),
  };
}

test('abort during model preparation never opens the microphone or emits a result', async () => {
  const f = fake();
  const gate = deferred();
  f.module.prepare = () => gate.promise;
  const engine = new AndroidParakeetStt(async () => f.module);
  const finals: string[] = [];
  const start = engine.start({ onFinal: (text) => finals.push(text) });
  await new Promise((r) => setImmediate(r));
  await engine.abort();
  gate.resolve();
  await start;
  assert.deepEqual(f.starts, []);
  assert.deepEqual(finals, []);
});

test('explicit stop and delayed native final commit only once', async () => {
  const f = fake();
  const engine = new AndroidParakeetStt(async () => f.module);
  const finals: string[] = [];
  await engine.start({ onFinal: (text) => finals.push(text) });
  const callback = [...f.listeners.get('onFinal')!][0]!;
  await engine.stop();
  callback({ sessionId: f.starts[0], text: 'duplicate' });
  assert.deepEqual(finals, ['The last word.']);
});

test('cancelled session callbacks cannot leak into a restarted recording', async () => {
  const f = fake();
  const engine = new AndroidParakeetStt(async () => f.module);
  const finals: string[] = [];
  const partials: string[] = [];
  await engine.start({ onFinal: (text) => finals.push(text) });
  const old = [...f.listeners.get('onFinal')!][0]!;
  const oldId = f.starts[0];
  await engine.abort();
  await engine.start({
    onFinal: (text) => finals.push(text),
    onPartial: (text) => partials.push(text),
  });
  old({ sessionId: oldId, text: 'stale' });
  f.emit('onPartial', { sessionId: f.starts[1], text: 'new full snapshot' });
  f.emit('onFinal', { sessionId: f.starts[1], text: 'new final' });
  assert.deepEqual(finals, ['new final']);
  assert.deepEqual(partials, ['new full snapshot']);
});

test('missing or corrupt files cannot prewarm and rejected checks resolve unavailable', async () => {
  const f = fake();
  let prepared = false;
  f.module.isInstalled = async () => false;
  f.module.prepare = async () => {
    prepared = true;
  };
  const engine = new AndroidParakeetStt(async () => f.module);
  assert.equal(await engine.prewarm(), false);
  assert.equal(prepared, false);
  f.module.isInstalled = async () => {
    throw new Error('corrupt');
  };
  assert.equal(await engine.isAvailable(), false);
});

test('dispose waits for preparation and releases the model; a subsequent start works', async () => {
  const f = fake();
  const gate = deferred();
  let disposed = false;
  f.module.prepare = () => gate.promise;
  f.module.dispose = async () => {
    disposed = true;
  };
  const engine = new AndroidParakeetStt(async () => f.module);
  const warm = engine.prewarm();
  await new Promise((r) => setImmediate(r));
  const dispose = engine.dispose();
  assert.equal(disposed, false);
  gate.resolve();
  await warm;
  await dispose;
  assert.equal(disposed, true);
  await engine.start({ onFinal: () => {} });
  assert.equal(f.starts.length, 1);
  await engine.abort();
});

test('a build without the optional native module stays unavailable and can be disposed', async () => {
  const engine = new AndroidParakeetStt(async () => null);
  assert.equal(await engine.isAvailable(), false);
  assert.equal(await engine.prewarm(), false);
  await assert.rejects(engine.start({ onFinal: () => assert.fail('No transcript without a module') }), /does not include Parakeet/);
  await engine.abort();
  await engine.dispose();
});
