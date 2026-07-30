import * as React from 'react';
import { View, StyleSheet } from 'react-native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import MaskedView from '@react-native-masked-view/masked-view';

type Tint = React.ComponentProps<typeof BlurView>['tint'];

/**
 * A progressive ("variable") blur strip pinned to the top edge — our stand-in for the iOS 26
 * scroll-edge fade.
 *
 * The old rationale here said the real effect "only attaches to a native RN `ScrollView`, and our
 * transcript is a SwiftUI `ScrollView` inside an `@expo/ui` `Host`, so neither can reach it".
 * **That was wrong** — it inherited the large-title misdiagnosis (#190). The native fade works
 * over a SwiftUI scroll perfectly well; what breaks it is an RN `<View>` between the screen and
 * the `Host`, which hides the scroll view from react-native-screens. Every migrated list screen
 * now gets the fade for free with none of this.
 *
 * This still earns its place on the two Code screens, for a different reason: they can't put the
 * `Host` at the screen root. The SwiftUI scroll is buried inside `ChatSurface` under two `<View>`
 * wrappers, with `ChatGlow`, this component and `ConnectionToast` as siblings around it.
 * Restoring the native fade there means restructuring so the Host comes first and the overlays are
 * absolutely positioned over it — worth doing, not yet done.
 *
 * We mask a single `BlurView` with a vertical `LinearGradient` alpha ramp: opaque only at the very
 * top edge (keeping the status bar legible), decaying across the nav-bar band and then tapering to
 * fully transparent below it. Because the mask drives the blur's own alpha, the frost dissolves to
 * *nothing* at the bottom edge — no hard line, no faint residue. Non-interactive; sits under the
 * nav bar and blurs the transcript scrolling beneath it.
 *
 * Deliberately light: a strong, flat-topped frost read as a solid slab bolted over the transcript,
 * when the content should stay visible-but-soft behind the bar. `intensity` and `BAR_ALPHA` are
 * the two dials — raise them if a title ever gets lost over a dense code block.
 */
const BAR_ALPHA = 0.6; // mask alpha where the nav-bar title sits, i.e. at the foot of the bar band

export function HeaderBlurFade({
  barHeight,
  fadeHeight = 72,
  tint = 'systemChromeMaterial',
  intensity = 30,
}: {
  /** Height of the frosted band (typically the nav bar: safe-area top + 44). */
  barHeight: number;
  /** How far the blur tapers below the bar before it hits zero. */
  fadeHeight?: number;
  tint?: Tint;
  /** Blur strength of the single layer (0–100). */
  intensity?: number;
}) {
  const total = barHeight + fadeHeight;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: total }}>
      <MaskedView
        style={StyleSheet.absoluteFill}
        maskElement={
          // Alpha 1 at the top edge, decaying to BAR_ALPHA by the foot of the bar, then to 0.
          <LinearGradient
            style={StyleSheet.absoluteFill}
            colors={['rgba(0,0,0,1)', `rgba(0,0,0,${BAR_ALPHA})`, 'rgba(0,0,0,0)']}
            locations={[0, barHeight / total, 1]}
          />
        }>
        <BlurView tint={tint} intensity={intensity} style={StyleSheet.absoluteFill} />
      </MaskedView>
    </View>
  );
}
