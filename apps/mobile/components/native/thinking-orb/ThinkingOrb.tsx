// React Native port of thinking-orbs' <ThinkingOrb> (MIT — see ATTRIBUTION.md).
// The upstream engine is unchanged; only the wrapper is native: instead of
// a DOM <canvas> + requestAnimationFrame drawing loop, we record a fresh
// Skia Picture each frame through the SkiaCtx2D shim and hand it to a
// <Canvas>.
import { useEffect, useMemo, useState } from 'react';
import { AppState, useColorScheme } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { Canvas, Picture, Skia, type SkPicture } from '@shopify/react-native-skia';
import { perf } from '@/lib/perfMeter';
import { MODE_DRAWS } from './engine/registry';
import type { ModeDraw } from './engine/types';
import type { ModeOpts } from './engine/profiles';
import { resolvePreset } from './presets';
import { SkiaCtx2D } from './skiaCtx';
import type { ThinkingOrbProps } from './types';

function record(draw: ModeDraw, size: number, tSec: number, dark: boolean, opts: ModeOpts): SkPicture {
  return perf.time('orb.record.ms', () => {
    const rec = Skia.PictureRecorder();
    const canvas = rec.beginRecording(Skia.XYWHRect(0, 0, size, size));
    draw(new SkiaCtx2D(canvas), size, tSec, dark, opts);
    return rec.finishRecordingAsPicture();
  });
}

export function ThinkingOrb({
  state = 'working',
  size = 64,
  theme = 'auto',
  speed = 1,
  paused = false,
  style,
}: ThinkingOrbProps) {
  const scheme = useColorScheme();
  const dark = theme === 'auto' ? scheme !== 'light' : theme === 'dark';

  const { mode, speed: baseSpeed, opts } = useMemo(() => resolvePreset(state, size), [state, size]);
  const draw = MODE_DRAWS[mode];
  const effSpeed = baseSpeed * speed;

  // Start on a deterministic representative frame (matches the web's
  // reduced-motion / paused still).
  const [initialPicture] = useState(() => record(draw, size, 0.6, dark, opts));
  // Skia observes the picture directly, so animation doesn't commit a React tree every frame.
  // The vendored painter still runs on JS; its cost is measured separately from React renders.
  const picture = useSharedValue(initialPicture);

  useEffect(() => {
    picture.set(record(draw, size, 0.6, dark, opts));
    if (paused) return;

    let raf: number | undefined;
    let active = false;
    const start = performance.now();
    const loop = () => {
      if (!active) return;
      const tSec = ((performance.now() - start) / 1000) * effSpeed;
      picture.set(record(draw, size, tSec, dark, opts));
      raf = requestAnimationFrame(loop);
    };
    const stop = () => {
      active = false;
      if (raf !== undefined) cancelAnimationFrame(raf);
      raf = undefined;
    };
    const resume = () => {
      if (active) return;
      active = true;
      raf = requestAnimationFrame(loop);
    };
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') resume();
      else stop();
    });
    if (AppState.currentState === 'active') resume();
    return () => {
      stop();
      subscription.remove();
    };
  }, [draw, size, dark, effSpeed, paused, opts, picture]);

  return (
    <Canvas style={[{ width: size, height: size }, style]}>
      <Picture picture={picture} />
    </Canvas>
  );
}
