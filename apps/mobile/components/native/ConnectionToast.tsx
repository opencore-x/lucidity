import * as React from 'react';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';
import { Button, Host, HStack, Image, ProgressView, Text as UIText } from '@expo/ui/swift-ui';
import { buttonStyle, glassEffect, padding, font } from '@/lib/ui/modifiers';
import { hostLabel, hostLabelAtStart } from '@/lib/hostLabel';

const WARN = '#FF9F0A';
const DANGER = '#FF6B6B';

// Gap below the transparent nav bar. The toast rides at the top, centered, so it stays
// clear of the composer — a taller/stacked composer or the keyboard can't collide with it.
const GAP = 8;

export type ConnState =
  | 'healthy'
  | 'connecting'
  | 'daemonOffline'
  | 'unauthorized'
  | 'unreachable'
  | 'otherDevice';

/** Collapse the raw socket/presence signals into one status the UI can debounce + render. */
export function connStateOf(
  status: string,
  daemonConnected: boolean,
  closeCode: number | null,
  yielded?: string | null,
): ConnState {
  if (status === 'open' && daemonConnected) return 'healthy'; // socket up AND daemon in the room
  // Parked for another device (#221) — has to outrank everything below, or the moment before
  // the socket actually closes reads as an ordinary 'connecting' and the toast says we're
  // still trying. We aren't: nothing happens here until the human taps Use here.
  if (yielded) return 'otherDevice';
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
 * Connection status as a small floating Liquid Glass capsule (native iOS 26 `glassEffect`),
 * matching {@link Toast}. Absolutely positioned just below the transparent nav bar and
 * centered, so it floats over the transcript, stays clear of the composer, and never
 * shifts layout. Reanimated drives the fade; the glass material is the native SwiftUI
 * `HStack`. Each failure point gets its own machine-named line, and the phone-actionable
 * ones (auth, unreachable) carry a small refresh icon.
 */
export function ConnectionToast({
  state,
  machine,
  topInset,
  onReconnect,
  colorScheme,
}: {
  state: ConnState;
  machine: string | null;
  topInset: number;
  onReconnect: () => void;
  colorScheme: 'dark' | 'light';
}) {
  if (state === 'healthy') return null;

  let label: string;
  let icon: React.ReactNode;
  let retry = false;
  // The one state whose action isn't a retry: the connection is fine, it's just somewhere else.
  // So the button says what it does instead of showing a refresh arrow.
  let useHere = false;
  if (state === 'otherDevice') {
    label = 'Lucid is in use on another device';
    icon = <Image systemName="iphone.and.arrow.forward" size={13} color={WARN} />;
    useHere = true;
  } else if (state === 'connecting') {
    label = `Connecting to ${machine ?? 'Lucid'}…`;
    icon = <ProgressView />;
  } else if (state === 'daemonOffline') {
    // Our socket's up but the daemon isn't — a phone retry can't help; it must come
    // back where the daemon runs. So: name it, no refresh icon.
    label = `${hostLabelAtStart(machine)} is offline — start the Lucid daemon`;
    icon = <Image systemName="exclamationmark.triangle.fill" size={13} color={WARN} />;
  } else if (state === 'unauthorized') {
    label = 'Not signed in — sign in again';
    icon = <Image systemName="person.crop.circle.badge.exclamationmark" size={13} color={WARN} />;
    retry = true;
  } else {
    label = `Can’t reach Lucid — same Wi‑Fi as ${hostLabel(machine)}?`;
    icon = <Image systemName="wifi.slash" size={13} color={DANGER} />;
    retry = true;
  }

  return (
    <Animated.View
      entering={FadeInDown.duration(220)}
      exiting={FadeOutUp.duration(180)}
      pointerEvents="box-none"
      style={{ position: 'absolute', top: topInset + GAP, left: 16, right: 16, alignItems: 'center' }}>
      <Host matchContents colorScheme={colorScheme}>
        <HStack spacing={6} modifiers={[padding({ horizontal: 12, vertical: 7 }), glassEffect({ glass: { variant: 'regular' }, shape: 'capsule' })]}>
          {icon}
          <UIText modifiers={[font({ size: 12 })]}>{label}</UIText>
          {useHere ? <Button label="Use here" onPress={onReconnect} modifiers={[buttonStyle('borderless')]} /> : null}
          {retry ? <Button systemImage="arrow.clockwise" onPress={onReconnect} modifiers={[buttonStyle('borderless')]} /> : null}
        </HStack>
      </Host>
    </Animated.View>
  );
}
