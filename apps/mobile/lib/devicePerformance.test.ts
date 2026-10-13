import test from 'node:test';
import assert from 'node:assert/strict';
import { createDevicePerformanceHistory } from './devicePerformance';
import { createPerfMeter, perfLines } from './perfMeter';
import { createForegroundSampler } from './foregroundSampler';

test('thermal history retains sampled peak, power changes and freshness across cooling', () => {
  let now = 100;
  const history = createDevicePerformanceHistory(() => now);
  history.sample(null);
  assert.equal(history.read().status, 'unavailable');
  history.sample({ thermalState: 'nominal', lowPowerMode: false });
  now += 5000;
  history.sample({ thermalState: 'serious', lowPowerMode: false });
  now += 5000;
  history.sample({ thermalState: 'nominal', lowPowerMode: true });
  now += 700;
  assert.equal(history.read().sampleAgeMs, 700);
  assert.equal(history.read().worstThermalState, 'serious');
  assert.deepEqual(history.read().changes.map(sample => sample.atMs), [0, 5000, 10000]);
  history.error();
  assert.equal(history.read().status, 'error', 'a failed read is not a nominal device');
  assert.equal(history.read().latest?.thermalState, 'nominal', 'retain the last successful sample with its age');
});

test('thermal history is bounded, does not invent nominal for unknown, and resets with the meter', () => {
  let now = 0;
  const meter = createPerfMeter(() => now);
  meter.device.sample({ thermalState: 'unknown', lowPowerMode: false });
  assert.equal(meter.read().device?.worstThermalState, null);
  for (let i = 0; i < 80; i++) {
    now += 5000;
    meter.device.sample({ thermalState: i % 2 ? 'light' : 'critical', lowPowerMode: false });
  }
  assert.equal(meter.read().device?.changes.length, 30);
  assert.equal(meter.read().device?.samples, 81);
  assert.equal(Object.fromEntries(perfLines(meter.read()))['worst sampled thermal state'], 'critical');
  meter.reset();
  assert.equal(meter.read().device?.samples, 0);
  assert.equal(meter.read().device?.latest, null);
  assert.equal(meter.read().device?.worstThermalState, null);
  meter.device.sample(null);
  assert.equal(Object.fromEntries(perfLines(meter.read()))['thermal state'], 'unavailable');
});

test('foreground sampling excludes a locked-phone gap and retains real foreground stalls', () => {
  let now = 0;
  let nextId = 0;
  let samples = 0;
  const frames = new Map<number, () => void>();
  const timers = new Map<number, () => void>();
  const durations: number[] = [];
  const sampler = createForegroundSampler({
    now: () => now,
    requestFrame: callback => { frames.set(++nextId, callback); return nextId; },
    cancelFrame: id => { frames.delete(id); },
    interval: (callback, ms) => { assert.equal(ms, 5000); timers.set(++nextId, callback); return nextId; },
    clearInterval: id => { timers.delete(id); },
    frame: ms => { durations.push(ms); },
    sample: () => { samples++; },
  });
  const tick = (ms: number) => {
    now += ms;
    const pending = [...frames.values()]; frames.clear(); pending.forEach(callback => callback());
  };
  sampler.setActive(true);
  sampler.setActive(true);
  assert.equal(samples, 1);
  assert.equal(timers.size, 1);
  tick(16); tick(16);
  sampler.setActive(false);
  assert.equal(frames.size, 0);
  assert.equal(timers.size, 0);
  tick(300000);
  sampler.setActive(true);
  assert.equal(samples, 2);
  tick(16); tick(16); tick(600);
  assert.deepEqual(durations, [16, 16, 600]);
  sampler.stop(); sampler.stop();
  assert.equal(frames.size, 0);
  assert.equal(timers.size, 0);
});
