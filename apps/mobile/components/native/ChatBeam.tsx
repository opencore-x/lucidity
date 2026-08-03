import * as React from 'react';
import { StyleSheet } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { useFocusEffect } from 'expo-router';
import { BorderBeam } from '@/vendor/border-beam-native';

/** How much room the beam gets above the screen's bottom edge. The line itself is drawn
 *  ON the box's bottom edge and its bloom rises inside the box, so anything taller than the
 *  tallest bloom gradient (~92pt, breathing) is headroom; anything shorter clips the glow. */
const BEAM_HEIGHT = 200;

/** A traveling beam along the very bottom edge of a Lucid chat, while Lucid is thinking.
 *
 *  Runs *alongside* {@link ChatGlow}, not instead of it: the Aurora is an ambient wash behind
 *  the whole transcript, this is a hard bright line skimming the bottom edge under the composer.
 *
 *  Mount/unmount is ours rather than the library's. `BorderBeam` keeps a Skia `useClock` frame
 *  callback alive for as long as it is mounted — its own `active` prop only fades the beam
 *  layers out — so leaving it mounted between turns would spin the UI thread all day. We mount
 *  on the way in and drop it on `onDeactivate`, once the fade-out has actually finished. */
export function ChatBeam({ thinking, scheme }: { thinking: boolean; scheme: 'dark' | 'light' }) {
  const reduced = useReducedMotion();

  const [focused, setFocused] = React.useState(true);
  useFocusEffect(
    React.useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, [])
  );

  const active = focused && thinking && !reduced;

  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => {
    if (active) setMounted(true);
  }, [active]);

  // `onDeactivate` fires when the fade-out completes, which may be after the user has already
  // sent the next message — re-read the live value rather than trusting the closure.
  const activeRef = React.useRef(active);
  React.useEffect(() => {
    activeRef.current = active;
  }, [active]);
  const handleDeactivate = React.useCallback(() => {
    if (!activeRef.current) setMounted(false);
  }, []);

  if (!mounted) return null;
  // Tuning knobs, so nobody has to read the vendored library again. What actually works on
  // `size="line"`:
  //   strength      0-1 overall opacity of the whole effect
  //   brightness    multiplier; falls back to the spec's 1.3
  //   saturation    multiplier on top of the theme preset (line: 1.2 dark / 1.95 light)
  //   duration      seconds per sweep, default 3.1 for line — lower is faster
  //   colorVariant  'colorful' | 'mono' | 'ocean' | 'sunset'  ('mono' forces staticColors)
  //   staticColors  kills the hue drift
  //   hueRange      degrees, but the line clamps it to 13 (`lineHueRangeCap`)
  //   BEAM_HEIGHT   above — the only vertical-coverage control there is
  //
  // Two traps. `tuning` typechecks and is a NO-OP here: only the pulse family reads it
  // (`LineBeam.tsx` never mentions it), so glowBoost/strokeOpacity etc. silently do nothing.
  // And horizontal coverage is not a prop — the left-to-right sweep and its mid-screen swell are
  // keyframes baked into `beam-spec.json` (`line.keyframes.travel`, x 0.06→0.94, w 0.5→1.5→0.5);
  // changing the extent means editing the vendored spec.
  //
  // Worth knowing before judging brightness: the line's LIGHT preset is far fainter than dark —
  // strokeOpacity 0.16 vs 1.14, bloom 0.30 vs 0.80. Check dark mode before concluding it's broken.
  return (
    <BorderBeam
      size="line"
      colorVariant="ocean"
      theme={scheme}
      strength={1}
      saturation={1.4}
      borderRadius={0}
      active={active}
      onDeactivate={handleDeactivate}
      style={styles.strip}>
      {null}
    </BorderBeam>
  );
}

const styles = StyleSheet.create({
  strip: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: BEAM_HEIGHT,
    pointerEvents: 'none',
  },
});
