import * as React from 'react';
import { Host, Image } from '@expo/ui/swift-ui';

/**
 * The icon seam for the custom tab bar.
 *
 * Every icon in this app is currently an SF Symbol rendered through `@expo/ui` — which is
 * iOS-only, and is the reason the app is effectively iOS-only today. A big part of the argument
 * for going custom (GH #96) is one bar that renders the same on iOS, Android and web, and that
 * can't be true while the icons are SF Symbols.
 *
 * Rather than pick the replacement unilaterally, everything routes through this one component so
 * the swap is a single-file change once the call is made. The options:
 *
 *   1. `@expo/vector-icons` — the standard Expo answer, thousands of glyphs, font-based so it
 *      needs no native rebuild. Lowest effort, least distinctive.
 *   2. Hand-drawn `react-native-svg` paths — already a dependency, no new package, and the only
 *      route to the "branded Lucid mark instead of an SF Symbol" that #96 actually asks for.
 *      Most work.
 *   3. Stay on SF Symbols and accept an iOS-only bar — cheapest, but gives up the reason for
 *      building this in the first place.
 *
 * Until then this renders SF Symbols, so iOS looks exactly as it does today and nothing else
 * regresses while the rest of the bar is being built.
 */

export type IconName = React.ComponentProps<typeof Image>['systemName'];

export function TabBarIcon({
  name,
  size = 22,
  color,
  scheme,
}: {
  name: IconName;
  size?: number;
  color: string;
  scheme: 'light' | 'dark';
}) {
  return (
    <Host matchContents colorScheme={scheme}>
      <Image systemName={name} size={size} color={color} />
    </Host>
  );
}
