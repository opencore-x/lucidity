import { memo, useEffect, useRef } from 'react';
import { MODE_DRAWS, resolvePreset, type Ctx2D, type OrbState, type OrbSize } from '@lucidity/shared/thinking-orb';
import { observeVisibility } from './visibility';

export const ThinkingOrb = memo(function ThinkingOrb({ state = 'working', paused = false, size = 20 }: {
  state?: OrbState; paused?: boolean; size?: OrbSize;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    const context = element?.getContext('2d');
    if (!element || !context) return;
    const preset = resolvePreset(state, size);
    const draw = MODE_DRAWS[preset.mode];
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let visible = false, frame: number | undefined;
    let lastDraw = -Infinity;
    const started = performance.now();
    const paint = (time: number) => {
      context.clearRect(0, 0, size, size);
      draw(context as Ctx2D, size, time, true, preset.opts);
    };
    const resize = () => {
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      element.width = element.height = Math.round(size * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      paint(0.6);
    };
    const stop = () => {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
    };
    const tick = (now: number) => {
      // Canvas drawing never publishes React state. Cap painting on high-refresh displays too.
      if (now - lastDraw >= 1000 / 30 - 1) {
        paint(((now - started) / 1000) * preset.speed);
        lastDraw = now;
      }
      frame = requestAnimationFrame(tick);
    };
    const sync = () => {
      if (!visible || paused || motion.matches) {
        stop();
        if (paused || motion.matches) paint(0.6);
      } else if (frame === undefined) {
        lastDraw = -Infinity;
        frame = requestAnimationFrame(tick);
      }
    };
    resize();
    const unobserve = observeVisibility(element, value => { visible = value; sync(); });
    motion.addEventListener('change', sync);
    window.addEventListener('resize', resize);
    return () => {
      stop();
      unobserve();
      motion.removeEventListener('change', sync);
      window.removeEventListener('resize', resize);
    };
  }, [state, paused, size]);
  return <canvas ref={canvas} className="thinking-orb" style={{ width: size, height: size }} width={size} height={size} aria-hidden="true" />;
});
