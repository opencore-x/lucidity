import { NativeModule, requireOptionalNativeModule } from 'expo';
import { AppState } from 'react-native';
import { createForegroundSampler } from './foregroundSampler';
import type { DevicePerformanceSample } from './devicePerformance';
import { perf } from './perfMeter';

declare class DevicePerformanceModule extends NativeModule {
  getSnapshot(): DevicePerformanceSample;
}
const device = requireOptionalNativeModule<DevicePerformanceModule>('DevicePerformance');
let watchers = 0;
let stop: (() => void) | undefined;

/** One shared sampler, including when more than one chat surface is mounted. */
export function watchFrames(): () => void {
  if (watchers++ === 0) {
    const sampler = createForegroundSampler({
      now: () => performance.now(),
      requestFrame: requestAnimationFrame,
      cancelFrame: cancelAnimationFrame,
      interval: setInterval,
      clearInterval,
      frame: perf.frame,
      sample: () => {
        try { perf.device.sample(device?.getSnapshot() ?? null); }
        catch { perf.device.error(); }
      },
    });
    const subscription = AppState.addEventListener('change', state => {
      sampler.setActive(state === 'active');
      if (state !== 'active') perf.scrolling(false);
    });
    sampler.setActive(AppState.currentState === 'active');
    stop = () => { sampler.stop(); subscription.remove(); perf.scrolling(false); };
  }
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    if (--watchers === 0) { stop?.(); stop = undefined; }
  };
}
