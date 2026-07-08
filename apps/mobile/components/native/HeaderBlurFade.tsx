import * as React from 'react';
import { View, StyleSheet } from 'react-native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import MaskedView from '@react-native-masked-view/masked-view';

type Tint = React.ComponentProps<typeof BlurView>['tint'];

/**
 * A progressive ("variable") blur strip pinned to the top edge — our stand-in for the iOS 26
 * scroll-edge fade. The real effect (and Bluesky's `expo-scroll-edge-effect`) only attaches to a
 * native RN `ScrollView`; our transcript is a SwiftUI `ScrollView` inside an `@expo/ui` `Host`,
 * so neither can reach it.
 *
 * We mask a single `BlurView` with a vertical `LinearGradient` alpha ramp: fully opaque through
 * the nav-bar band (so the floating title/buttons stay legible), then a smooth fade to fully
 * transparent below it. Because the mask drives the blur's own alpha, the frost dissolves to
 * *nothing* at the bottom edge — no hard line, no faint residue. Non-interactive; sits under the
 * nav bar and blurs the transcript scrolling beneath it.
 */
export function HeaderBlurFade({
  barHeight,
  fadeHeight = 48,
  tint = 'systemChromeMaterial',
  intensity = 60,
}: {
  /** Height of the fully-frosted band (typically the nav bar: safe-area top + 44). */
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
          // Alpha 1 (visible) through the bar, ramping to alpha 0 (hidden) at the bottom edge.
          <LinearGradient
            style={StyleSheet.absoluteFill}
            colors={['rgba(0,0,0,1)', 'rgba(0,0,0,1)', 'rgba(0,0,0,0)']}
            locations={[0, barHeight / total, 1]}
          />
        }>
        <BlurView tint={tint} intensity={intensity} style={StyleSheet.absoluteFill} />
      </MaskedView>
    </View>
  );
}
