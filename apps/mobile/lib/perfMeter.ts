import { createDevicePerformanceHistory, type DevicePerformanceReading } from './devicePerformance';

/**
 * A meter for "the app stutters when a chat gets long" (#504). It answers three things from the
 * phone itself: how long JS frames take, how often the chat redraws, and how much time goes to
 * the two pieces of work that grow with history. Readings are shown in the Room health sheet and
 * travel with a diagnostics report, so one taken on a phone can be read on the Mac.
 *
 * Everything is cumulative since the last `reset()`, apart from the frame samples, which are the
 * most recent {@link FRAME_SAMPLES}. Recording costs a couple of array writes.
 */
export interface PerfTimer { count: number; totalMs: number; maxMs: number }
export interface PerfReading {
  /** How long this reading has been accumulating. */
  windowMs: number;
  device?: DevicePerformanceReading;
  frames: { samples: number; p50: number; p95: number; max: number; over50: number; over100: number };
  /** Frames sampled only while the transcript was being scrolled. At 60fps a frame is 16.7ms. */
  scroll: { samples: number; over25: number; over50: number; max: number };
  timers: Record<string, PerfTimer>;
  counts: Record<string, number>;
  context: Record<string, number>;
}

const FRAME_SAMPLES = 1800; // about 30s at 60fps

export function createPerfMeter(now: () => number = () => performance.now()) {
  let since = now();
  const device = createDevicePerformanceHistory(now);
  let frames: number[] = [];
  let over50 = 0;
  let over100 = 0;
  let scroll = { samples: 0, over25: 0, over50: 0, max: 0 };
  let scrolling = false;
  let timers: Record<string, PerfTimer> = {};
  let counts: Record<string, number> = {};
  let context: Record<string, number> = {};
  const at = (sorted: number[], q: number) =>
    sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]! : 0;
  const round = (ms: number) => Math.round(ms * 10) / 10;
  return {
    device,
    /** One JS frame took `ms` since the previous one. */
    frame(ms: number): void {
      frames.push(ms);
      if (frames.length > FRAME_SAMPLES) frames.shift();
      if (ms > 50) over50 += 1;
      if (ms > 100) over100 += 1;
      if (scrolling) {
        scroll.samples += 1;
        if (ms > 25) scroll.over25 += 1;
        if (ms > 50) scroll.over50 += 1;
        if (ms > scroll.max) scroll.max = ms;
      }
    },
    /** The transcript started or stopped being scrolled by hand. */
    scrolling(active: boolean): void {
      scrolling = active;
    },
    isScrolling: () => scrolling,
    /** Charge `ms` to `name` when the duration was measured elsewhere. */
    add(name: string, ms: number): void {
      const timer = (timers[name] ??= { count: 0, totalMs: 0, maxMs: 0 });
      timer.count += 1;
      timer.totalMs += ms;
      if (ms > timer.maxMs) timer.maxMs = ms;
    },
    /** Run `work` and charge its duration to `name`. */
    time<T>(name: string, work: () => T): T {
      const start = now();
      try {
        return work();
      } finally {
        const ms = now() - start;
        const timer = (timers[name] ??= { count: 0, totalMs: 0, maxMs: 0 });
        timer.count += 1;
        timer.totalMs += ms;
        if (ms > timer.maxMs) timer.maxMs = ms;
      }
    },
    count(name: string, by = 1): void {
      counts[name] = (counts[name] ?? 0) + by;
    },
    /** A fact about what is being measured, such as how many messages the chat holds. */
    set(name: string, value: number): void {
      context[name] = value;
    },
    read(): PerfReading {
      const sorted = [...frames].sort((a, b) => a - b);
      return {
        windowMs: Math.round(now() - since),
        device: device.read(),
        frames: {
          samples: sorted.length,
          p50: round(at(sorted, 0.5)),
          p95: round(at(sorted, 0.95)),
          max: round(sorted.at(-1) ?? 0),
          over50,
          over100,
        },
        scroll: { ...scroll, max: round(scroll.max) },
        timers: Object.fromEntries(
          Object.entries(timers).map(([name, t]) => [
            name,
            { count: t.count, totalMs: round(t.totalMs), maxMs: round(t.maxMs) },
          ]),
        ),
        counts: { ...counts },
        context: { ...context },
      };
    },
    reset(): void {
      since = now();
      device.reset();
      frames = [];
      over50 = 0;
      over100 = 0;
      scroll = { samples: 0, over25: 0, over50: 0, max: 0 };
      timers = {};
      counts = {};
    },
  };
}

export const perf = createPerfMeter();

let lastKeyAt = -Infinity;
/** A key was typed in the composer. */
export function noteKeystroke(): void {
  perf.count('composer.keystroke');
  lastKeyAt = performance.now();
}
/** The chat surface redrew. A render near a keystroke is an overlap, not proof that typing caused it. */
export function noteChatRender(): void {
  perf.count('chat.render');
  if (performance.now() - lastKeyAt < 300) perf.count('chat.render.typing');
  if (perf.isScrolling()) perf.count('chat.render.scrolling');
}

const per = (timer: PerfTimer | undefined) =>
  timer?.count ? `${(timer.totalMs / timer.count).toFixed(1)} avg, ${timer.maxMs} max, ${timer.count}x` : 'none yet';

/** The reading as labelled lines, for the Room health sheet and the copied dump. */
export function perfLines(reading: PerfReading): [label: string, value: string][] {
  const seconds = Math.max(1, reading.windowMs / 1000);
  const keys = reading.counts['composer.keystroke'] ?? 0;
  return [
    ['since reset (wall time)', `${Math.round(seconds)}s`],
    ['thermal state', reading.device?.status === 'available' ? reading.device.latest?.thermalState ?? 'unknown' : reading.device?.status ?? 'not recorded'],
    ['worst sampled thermal state', reading.device?.worstThermalState ?? 'not recorded'],
    ['Low Power Mode', reading.device?.status === 'available' && reading.device.latest ? (reading.device.latest.lowPowerMode ? 'on' : 'off') : 'unavailable'],
    ['device sample age', reading.device?.sampleAgeMs != null ? `${(reading.device.sampleAgeMs / 1000).toFixed(1)}s` : 'not recorded'],
    ['chat size', `${reading.context['chat.messages'] ?? 0} msgs, ${reading.context['chat.chars'] ?? 0} chars`],
    ['frame ms (p50 / p95 / max)', `${reading.frames.p50} / ${reading.frames.p95} / ${reading.frames.max}`],
    ['stalls over 50ms / 100ms', `${reading.frames.over50} / ${reading.frames.over100}`],
    ['chat redraws', `${reading.counts['chat.render'] ?? 0} (${((reading.counts['chat.render'] ?? 0) / seconds).toFixed(1)}/s)`],
    ['scroll frames (over 25ms / 50ms / max)', reading.scroll.samples ? `${reading.scroll.over25} / ${reading.scroll.over50} / ${reading.scroll.max} of ${reading.scroll.samples}` : 'scroll to measure'],
    ['redraws while scrolling', `${reading.counts['chat.render.scrolling'] ?? 0}`],
    ['chat redraw ms', per(reading.timers['chat.render.ms'])],
    ['orb draw ms', per(reading.timers['orb.record.ms'])],
    ['redraws per keystroke', keys ? `${((reading.counts['chat.render.typing'] ?? 0) / keys).toFixed(1)} over ${keys} keys` : 'type to measure'],
    ['receipt scan ms', per(reading.timers['receiptKey'])],
    ['transcript build ms', per(reading.timers['transcript.build'])],
    ['draft save ms (per key)', per(reading.timers['draft.put'])],
    ['history save ms', per(reading.timers['save.serialize.lucid-sessions'])],
    ['history size', `${Math.round((reading.context['save.bytes.lucid-sessions'] ?? 0) / 1024)} KB`],
  ];
}
