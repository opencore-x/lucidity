export type ThermalState = 'nominal' | 'fair' | 'serious' | 'critical' |
  'light' | 'moderate' | 'severe' | 'emergency' | 'shutdown' | 'unknown';
export interface DevicePerformanceSample {
  thermalState: ThermalState;
  lowPowerMode: boolean;
}
type TimedSample = DevicePerformanceSample & { atMs: number };
export interface DevicePerformanceReading {
  status: 'not-recorded' | 'available' | 'unavailable' | 'error';
  samples: number;
  latest: TimedSample | null;
  sampleAgeMs: number | null;
  worstThermalState: ThermalState | null;
  /** Last 30 observed changes, relative to the meter's reset. Sampling interval is 5 seconds. */
  changes: TimedSample[];
}
const severity: Record<ThermalState, number> = {
  unknown: -1, nominal: 0, fair: 1, light: 1, moderate: 2,
  serious: 3, severe: 3, critical: 4, emergency: 5, shutdown: 6,
};

export function createDevicePerformanceHistory(now: () => number) {
  let since = now();
  let status: DevicePerformanceReading['status'] = 'not-recorded';
  let samples = 0;
  let latest: TimedSample | null = null;
  let worst: ThermalState | null = null;
  let changes: TimedSample[] = [];
  return {
    sample(value: DevicePerformanceSample | null) {
      if (!value) { status = 'unavailable'; return; }
      status = 'available';
      samples++;
      const next = { ...value, atMs: Math.round(now() - since) };
      if (!latest || latest.thermalState !== value.thermalState || latest.lowPowerMode !== value.lowPowerMode) {
        changes.push(next);
        if (changes.length > 30) changes.shift();
      }
      latest = next;
      if (severity[value.thermalState] > (worst === null ? -1 : severity[worst])) worst = value.thermalState;
    },
    error() { status = 'error'; },
    read(): DevicePerformanceReading {
      return {
        status, samples, latest: latest ? { ...latest } : null,
        sampleAgeMs: latest ? Math.max(0, Math.round(now() - since - latest.atMs)) : null,
        worstThermalState: worst,
        changes: changes.map(sample => ({ ...sample })),
      };
    },
    reset() {
      since = now(); status = 'not-recorded'; samples = 0; latest = null; worst = null; changes = [];
    },
  };
}
