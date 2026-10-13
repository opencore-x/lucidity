import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createForegroundSampler } from './foregroundSampler';
import { createPerfMeter } from './perfMeter';
import type { DevicePerformanceSample } from './devicePerformance';

function setup(native: { getSnapshot(): DevicePerformanceSample } | null) {
  const perf = createPerfMeter(() => 0);
  let nextId = 0;
  const frames = new Map<number, () => void>();
  const timers = new Map<number, () => void>();
  const listeners = new Set<(state: string) => void>();
  const mocks: Record<string, unknown> = {
    expo: { requireOptionalNativeModule: () => native },
    'react-native': { AppState: {
      currentState: 'active',
      addEventListener: (_name: string, callback: (state: string) => void) => {
        listeners.add(callback);
        return { remove: () => listeners.delete(callback) };
      },
    } },
    './foregroundSampler': { createForegroundSampler },
    './perfMeter': { perf },
  };
  const source = readFileSync(new URL('./perfMonitor.ts', import.meta.url), 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {} as { watchFrames(): () => void };
  runInNewContext(output, {
    exports, require: (name: string) => { assert.ok(name in mocks, name); return mocks[name]; },
    performance: { now: () => 0 },
    requestAnimationFrame: (fn: () => void) => { frames.set(++nextId, fn); return nextId; },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    setInterval: (fn: () => void) => { timers.set(++nextId, fn); return nextId; },
    clearInterval: (id: number) => timers.delete(id),
  });
  return { ...exports, perf, frames, timers, listeners };
}

test('an old native binary shares one sampler across chats and cleans up after the last one', () => {
  const f = setup(null);
  const first = f.watchFrames();
  const second = f.watchFrames();
  assert.equal(f.perf.read().device?.status, 'unavailable');
  assert.equal(f.frames.size, 1);
  assert.equal(f.timers.size, 1);
  assert.equal(f.listeners.size, 1);
  first(); first();
  assert.equal(f.frames.size, 1);
  second();
  assert.equal(f.frames.size, 0);
  assert.equal(f.timers.size, 0);
  assert.equal(f.listeners.size, 0);
});

test('a native read failure is recorded and does not break chat sampling or foreground recovery', () => {
  let fail = true;
  const f = setup({ getSnapshot: () => {
    if (fail) throw new Error('native read failed');
    return { thermalState: 'fair', lowPowerMode: true };
  } });
  const stop = f.watchFrames();
  assert.equal(f.perf.read().device?.status, 'error');
  assert.equal(f.frames.size, 1);
  f.perf.scrolling(true);
  f.listeners.forEach(fn => fn('background'));
  assert.equal(f.perf.isScrolling(), false);
  assert.equal(f.frames.size, 0);
  fail = false;
  f.listeners.forEach(fn => fn('active'));
  assert.equal(f.perf.read().device?.latest?.thermalState, 'fair');
  assert.equal(f.perf.read().device?.latest?.lowPowerMode, true);
  stop();
});
