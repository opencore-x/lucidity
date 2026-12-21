import { monitorEventLoopDelay } from 'node:perf_hooks';

function summarize(values: number[]) {
  values.sort((a, b) => a - b);
  const percentile = (p: number) => values.at(Math.ceil(values.length * p) - 1) ?? null;
  return { n: values.length, p50Ms: percentile(.5), p95Ms: percentile(.95),
    totalMs: values.reduce((total, value) => total + value, 0) };
}

/** Fixture measurements from the daemon process. Timed method calls can nest. */
export function daemonProfiler() {
  const delay = monitorEventLoopDelay({ resolution: 10 });
  const samples = new Map<string, number[]>();
  delay.enable();
  return {
    wrap<T, A extends unknown[], R>(name: string, operation: (this: T, ...args: A) => R) {
      return function (this: T, ...args: A): R {
        const start = performance.now();
        try { return operation.apply(this, args); }
        finally {
          let values = samples.get(name);
          if (!values) { values = []; samples.set(name, values); }
          values.push(performance.now() - start);
        }
      };
    },
    finish() {
      delay.disable();
      const milliseconds = (value: number) => delay.count ? value / 1e6 : null;
      return { loop: { resolutionMs: 10, n: delay.count, p50Ms: milliseconds(delay.percentile(50)),
        p95Ms: milliseconds(delay.percentile(95)), maxMs: milliseconds(delay.max) },
        synchronous: Object.fromEntries([...samples].map(([name, values]) => [name, summarize(values)])) };
    },
  };
}

export type DaemonProfile = ReturnType<ReturnType<typeof daemonProfiler>['finish']>;
