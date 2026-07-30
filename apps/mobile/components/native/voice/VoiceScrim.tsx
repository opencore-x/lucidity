import * as React from 'react';
import { View, StyleSheet } from 'react-native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import MaskedView from '@react-native-masked-view/masked-view';

type Tint = React.ComponentProps<typeof BlurView>['tint'];

/** Where the frost reaches full strength, as a fraction of the band from its top edge. Below this
 *  it's solid frost; above it, the ramp to nothing. */
const SOLID_AT = 0.4;

/**
 * A progressive frost rising from the bottom edge, behind the voice overlay (#326).
 *
 * A single `BlurView` masked by a vertical `LinearGradient` alpha ramp, so the frost dissolves to
 * *nothing* at its top edge rather than ending on a hard line. The Code screens used to run the
 * mirror image of this at the top edge (`HeaderBlurFade`); that one is gone, because a scroll view
 * fades its own content under a nav bar natively. This one keeps the manual technique on purpose —
 * there is no scroll view here to ask. It frosts a band of whatever the *overlay* covers.
 *
 * It exists because the overlay is a Modal covering the whole window, tab bar included. Without
 * it the waveform drew straight over live UI — Dashboard cards, the shortcut row, the tab bar's
 * labels — and the bars were unreadable against them. Frosting that band pushes everything behind
 * Lucid out of focus while keeping the screen recognisably *there*, which is the whole point of
 * summoning it over your page rather than on top of a blank one.
 *
 * Deliberately stronger than the header's (which only has to keep a title legible over a
 * transcript): this one is competing with a native glass tab bar.
 */
export function VoiceScrim({ height, scheme }: { height: number; scheme: 'dark' | 'light' }) {
  const tint: Tint = scheme === 'dark' ? 'systemChromeMaterialDark' : 'systemChromeMaterialLight';
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height }}>
      <MaskedView
        style={StyleSheet.absoluteFill}
        maskElement={
          <LinearGradient
            style={StyleSheet.absoluteFill}
            colors={['rgba(0,0,0,0)', 'rgba(0,0,0,0.92)', 'rgba(0,0,0,1)']}
            locations={[0, SOLID_AT, 1]}
          />
        }>
        <BlurView tint={tint} intensity={88} style={StyleSheet.absoluteFill} />
      </MaskedView>
    </View>
  );
}
