/** Keep suspension gaps out of frame timings and stop diagnostic work when inactive. */
export function createForegroundSampler<Timer>(clock: {
  now(): number;
  requestFrame(callback: () => void): number;
  cancelFrame(handle: number): void;
  interval(callback: () => void, ms: number): Timer;
  clearInterval(timer: Timer): void;
  frame(ms: number): void;
  sample(): void;
}) {
  let active = false;
  let frame: number | undefined;
  let timer: Timer | undefined;
  let previous: number | undefined;
  const tick = () => {
    if (!active) return;
    const next = clock.now();
    if (previous !== undefined) clock.frame(next - previous);
    previous = next;
    frame = clock.requestFrame(tick);
  };
  const setActive = (next: boolean) => {
    if (next === active) return;
    active = next;
    previous = undefined;
    if (active) {
      clock.sample();
      timer = clock.interval(clock.sample, 5000);
      frame = clock.requestFrame(tick);
    } else {
      if (frame !== undefined) clock.cancelFrame(frame);
      if (timer !== undefined) clock.clearInterval(timer);
      frame = undefined;
      timer = undefined;
    }
  };
  return { setActive, stop: () => setActive(false) };
}
