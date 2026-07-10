import * as React from 'react';
import { Keyboard, Platform } from 'react-native';
import Animated, { FadeInUp, FadeOutDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Host, HStack, Image, ProgressView, Text as UIText } from '@expo/ui/swift-ui';
import { buttonStyle, glassEffect, padding, font } from '@expo/ui/swift-ui/modifiers';
import { hostLabel, hostLabelAtStart } from '@/lib/hostLabel';

const WARN = '#FF9F0A';
const DANGER = '#FF6B6B';

// Roughly the composer's height, so the toast lands just above the "Ask Lucid…" input
// rather than on top of it. `insets.bottom` already accounts for the native tab bar, so
// no extra tab-bar clearance is added — otherwise it double-counts and the toast floats
// too far above the input when the keyboard is down. Tuned by eye, not exact.
const COMPOSER_CLEARANCE = 72;
const GAP = 8;

/** Track the keyboard height so the toast rides just above the composer, which itself
 *  floats above the keyboard natively. Returns 0 when the keyboard is down. */
function useKeyboardHeight(): number {
  const [height, setHeight] = React.useState(0);
  React.useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillChangeFrame' : 'keyboardDidShow', (e) =>
      setHeight(e.endCoordinates?.height ?? 0),
    );
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}

export type ConnState = 'healthy' | 'connecting' | 'daemonOffline' | 'unauthorized' | 'unreachable';

/** Collapse the raw socket/presence signals into one status the UI can debounce + render. */
export function connStateOf(status: string, daemonConnected: boolean, closeCode: number | null): ConnState {
  if (status === 'open' && daemonConnected) return 'healthy'; // socket up AND daemon in the room
  if (status === 'connecting') return 'connecting';
  if (status === 'open') return 'daemonOffline'; // our socket's up, but the Mac's daemon isn't
  if (closeCode === 4401) return 'unauthorized';
  return 'unreachable';
}

/**
 * Debounce the connection state so a sub-second blip — the daemon restarting, a brief
 * Wi‑Fi hiccup, a reconnect — doesn't flash the toast. The UI only reflects a state once
 * it has held for `ms`; while the socket flaps faster than that, the last stable state
 * stays put. Starts 'healthy' so a fast cold-launch connect never flashes anything.
 */
export function useStableConnState(live: ConnState, ms = 600): ConnState {
  const [stable, setStable] = React.useState<ConnState>('healthy');
  React.useEffect(() => {
    if (live === stable) return;
    const t = setTimeout(() => setStable(live), ms);
    return () => clearTimeout(t);
  }, [live, stable, ms]);
  return stable;
}

/**
 * Connection status as a floating Liquid Glass capsule (native iOS 26 `glassEffect`),
 * matching {@link Toast}. Absolutely positioned just above the composer (and rides up
 * with the keyboard), so it floats over the transcript and never shifts layout.
 * Reanimated drives the fade; the glass material is the native SwiftUI `HStack`. Each
 * failure point gets its own machine-named line, and the phone-actionable ones (auth,
 * unreachable) carry a small refresh icon.
 */
export function ConnectionToast({
  state,
  machine,
  onReconnect,
  colorScheme,
}: {
  state: ConnState;
  machine: string | null;
  onReconnect: () => void;
  colorScheme: 'dark' | 'light';
}) {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  if (state === 'healthy') return null;

  // Sit just above the composer: above the keyboard when it's up, else above the
  // tab bar's safe area. The composer itself hugs whichever of those it's over.
  const bottom = (keyboard > 0 ? keyboard : insets.bottom) + COMPOSER_CLEARANCE + GAP;

  let label: string;
  let icon: React.ReactNode;
  let retry = false;
  if (state === 'connecting') {
    label = `Connecting to ${machine ?? 'Lucid'}…`;
    icon = <ProgressView />;
  } else if (state === 'daemonOffline') {
    // Our socket's up but the daemon isn't — a phone retry can't help; it must come
    // back where the daemon runs. So: name it, no refresh icon.
    label = `${hostLabelAtStart(machine)} is offline — start the Lucid daemon`;
    icon = <Image systemName="exclamationmark.triangle.fill" size={15} color={WARN} />;
  } else if (state === 'unauthorized') {
    label = 'Not signed in — sign in again';
    icon = <Image systemName="person.crop.circle.badge.exclamationmark" size={15} color={WARN} />;
    retry = true;
  } else {
    label = `Can’t reach Lucid — same Wi‑Fi as ${hostLabel(machine)}?`;
    icon = <Image systemName="wifi.slash" size={15} color={DANGER} />;
    retry = true;
  }

  return (
    <Animated.View
      entering={FadeInUp.duration(220)}
      exiting={FadeOutDown.duration(180)}
      pointerEvents="box-none"
      style={{ position: 'absolute', bottom, left: 16, right: 16, alignItems: 'flex-start' }}>
      <Host matchContents colorScheme={colorScheme}>
        <HStack spacing={8} modifiers={[padding({ horizontal: 14, vertical: 9 }), glassEffect({ glass: { variant: 'regular' }, shape: 'capsule' })]}>
          {icon}
          <UIText modifiers={[font({ size: 13 })]}>{label}</UIText>
          {retry ? <Button systemImage="arrow.clockwise" onPress={onReconnect} modifiers={[buttonStyle('borderless')]} /> : null}
        </HStack>
      </Host>
    </Animated.View>
  );
}
