// React Native port of thinking-orbs' <ThinkingOrb> (MIT — see ATTRIBUTION.md).
// The upstream engine is unchanged; only the wrapper is native: instead of
// a DOM <canvas> + requestAnimationFrame drawing loop, we record a fresh
// Skia Picture each frame through the SkiaCtx2D shim and hand it to a
// <Canvas>.
//
// PROTOTYPE NOTE: the frame loop drives React state at ~60fps. That's fine
// for a single small isolated orb, but for production this clock should be
// hoisted onto the UI thread (Skia `useClock` / a reanimated shared value)
// once the engine draw is worklet-ready, so the JS thread and the React
// reconciler stay idle while the orb spins.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useColorScheme } from 'react-native';
import { Canvas, Picture, Skia, type SkPicture } from '@shopify/react-native-skia';
import { MODE_DRAWS } from './engine/registry';
import type { ModeDraw } from './engine/types';
import type { ModeOpts } from './engine/profiles';
import { resolvePreset } from './presets';
import { SkiaCtx2D } from './skiaCtx';
import type { ThinkingOrbProps } from './types';

function record(draw: ModeDraw, size: number, tSec: number, dark: boolean, opts: ModeOpts): SkPicture {
  const rec = Skia.PictureRecorder();
  const canvas = rec.beginRecording(Skia.XYWHRect(0, 0, size, size));
  draw(new SkiaCtx2D(canvas), size, tSec, dark, opts);
  return rec.finishRecordingAsPicture();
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
  const [picture, setPicture] = useState<SkPicture>(() => record(draw, size, 0.6, dark, opts));
  const rafRef = useRef(0);

  useEffect(() => {
    if (paused) {
      setPicture(record(draw, size, 0.6, dark, opts));
      return;
    }
    const start = Date.now();
    const loop = () => {
      const tSec = ((Date.now() - start) / 1000) * effSpeed;
      setPicture(record(draw, size, tSec, dark, opts));
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [draw, size, dark, effSpeed, paused, opts]);

  return (
    <Canvas style={[{ width: size, height: size }, style]}>
      <Picture picture={picture} />
    </Canvas>
  );
}
