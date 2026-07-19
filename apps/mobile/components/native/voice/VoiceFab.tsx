import * as React from 'react';
import { View, StyleSheet } from 'react-native';
import { useSegments } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Host, Button, Image } from '@expo/ui/swift-ui';
import { fabGlass, ACCENT } from '../lucidChat';
import { useVoiceOverlayStore } from '@/stores/voiceOverlayStore';
import { useEnvStore } from '@/stores/envStore';
import { useColorScheme } from '@/hooks/useColorScheme';

/** Clears the floating iOS 26 glass tab bar. Same figure `Toast` uses to sit above it — the bar
 *  overlays content rather than displacing it, so nothing reserves this for us. */
const TAB_BAR_CLEARANCE = 60;

/**
 * Route groups that already have their own way to reach Lucid. Code owns a fab column and a
 * composer with a mic in it, so a second summon six inches away would be two controls doing almost
 * the same thing. Rule: the FAB appears exactly where a composer doesn't.
 *
 * Matched on SEGMENTS, not pathname. `(tabs)` and `(code)` are both route groups, so they strip
 * out of the URL entirely — Code and the Dashboard both resolve to `/`, and a pathname test can't
 * tell them apart. Segments keep the group names.
 */
const HAS_OWN_COMPOSER = new Set(['(code)']);

/**
 * The persistent summon for Lucid (#326) — one tap to voice, from any tab screen.
 *
 * This is a FAB rather than the Lucid tab because a native tab **cannot** be tapped without
 * navigating: `expo-router`'s native tabs navigator emits `tabPress` without `canPreventDefault`
 * and dispatches `JUMP_TO` on the next line regardless. Intercepting it isn't possible, and
 * navigating would defeat the point — Lucid has to arrive on the screen you're already reading.
 *
 * Sits *above* the native tab bar rather than over it, so it needs no z-order gamble.
 */
export function VoiceFab() {
  const insets = useSafeAreaInsets();
  const segments = useSegments();
  const openVoice = useVoiceOverlayStore((s) => s.openVoice);
  const voiceOpen = useVoiceOverlayStore((s) => s.voiceOpen);
  const voiceMode = useEnvStore((s) => s.voiceMode);
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';

  // Hidden while the overlay is up: the overlay has its own close control, and a FAB peeking from
  // behind a Modal reads as a second, competing affordance.
  if (!voiceMode || voiceOpen || segments.some((seg) => HAS_OWN_COMPOSER.has(seg))) return null;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrap, { bottom: insets.bottom + TAB_BAR_CLEARANCE }]}>
      <Host matchContents colorScheme={scheme}>
        <Button onPress={openVoice}>
          <Image systemName="waveform" size={24} color={ACCENT} modifiers={fabGlass()} />
        </Button>
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', right: 16 },
});
