import * as React from 'react';
import { View } from 'react-native';
import { BlurView } from 'expo-blur';

type Tint = React.ComponentProps<typeof BlurView>['tint'];

/**
 * A progressive ("variable") blur strip pinned to the top edge — our stand-in for the iOS 26
 * scroll-edge fade. The real effect (and Bluesky's `expo-scroll-edge-effect`) only attaches to a
 * native RN `ScrollView`; our transcript is a SwiftUI `ScrollView` inside an `@expo/ui` `Host`,
 * so neither can reach it. Instead we stack N blur layers of increasing height: the nav-bar band
 * is covered by every layer (fully frosted, so the floating title/buttons stay legible) and each
 * successive layer reaches a little further down, so the blur *tapers* to zero below the bar —
 * a soft gradient instead of the hard-edged frosted bar that `headerBlurEffect` gave (which is
 * what read as "not native"). Non-interactive; sits under the nav bar and blurs the transcript
 * scrolling beneath it.
 */
export function HeaderBlurFade({
  barHeight,
  fadeHeight = 44,
  tint = 'systemChromeMaterial',
  layers = 8,
  intensity = 14,
}: {
  /** Height of the fully-frosted band (typically the nav bar: safe-area top + 44). */
  barHeight: number;
  /** How far the blur tapers below the bar before it hits zero. */
  fadeHeight?: number;
  tint?: Tint;
  layers?: number;
  /** Per-layer blur; compounds across layers, so keep it low (top ≈ layers × intensity). */
  intensity?: number;
}) {
  const total = barHeight + fadeHeight;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: total }}>
      {Array.from({ length: layers }).map((_, i) => {
        // Each layer reaches a little further down (deeper coverage as i grows) AND is fainter,
        // so the nav-bar band stacks every (opaque) layer while the bottom edge is only the last,
        // near-transparent layer — the frost tapers to nothing instead of cutting off hard.
        const reach = (i + 1) / layers;
        const opacity = 1 - i / layers; // layer 0 = 1.0 … last ≈ 1/layers
        return (
          <BlurView
            key={i}
            tint={tint}
            intensity={intensity}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, height: barHeight + fadeHeight * reach, opacity }}
          />
        );
      })}
    </View>
  );
}
