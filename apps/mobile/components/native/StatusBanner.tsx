import * as React from 'react';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';
import { Button, Host, HStack, Image, ProgressView, Text as UIText } from '@expo/ui/swift-ui';
import { buttonStyle, glassEffect, padding, font } from '@/lib/ui/modifiers';
import type { ConnState } from './connState';
import { useComputerUpdates } from '@/hooks/useComputerUpdates';
import { computerUpdateNotice } from '@/lib/computer-update-notice';

// The state machine lives in `connState.ts` so the Android twin can share it rather than keep a
// second copy of the debounce — see the note there. Re-exported so every call site keeps
// importing these from this module.
export { connStateOf, useStableConnState, type ConnState } from './connState';

const WARN = '#FF9F0A';
const DANGER = '#FF6B6B';

// Gap below the transparent nav bar. The banner rides at the top, centered, so it stays
// clear of the composer — a taller/stacked composer or the keyboard can't collide with it.
const GAP = 8;

/**
 * Connection status and worktree progress in a floating Liquid Glass capsule,
 * matching {@link Toast}. Absolutely positioned just below the transparent nav bar and
 * centered, so it floats over the transcript, stays clear of the composer, and never
 * shifts layout. Reanimated drives the fade; the glass material is the native SwiftUI
 * `HStack`. Each failure point gets its own machine-named line, and the phone-actionable
 * ones (auth, unreachable) carry a small refresh icon.
 */
export function StatusBanner({
  state,
  activityLabel,
  machine,
  topInset,
  onReconnect,
  colorScheme,
}: {
  state: ConnState;
  activityLabel?: string;
  machine: string | null;
  topInset: number;
  onReconnect: () => void;
  colorScheme: 'dark' | 'light';
}) {
  const update = computerUpdateNotice(useComputerUpdates(), machine);
  if (!update && ((state === 'healthy' && !activityLabel) || state === 'daemonOffline')) return null;

  let label: string;
  let icon: React.ReactNode;
  let retry = false;
  // The one state whose action isn't a retry: the connection is fine, it's just somewhere else.
  // So the button says what it does instead of showing a refresh arrow.
  let useHere = false;
  if (update && state !== 'unauthorized') {
    label = update.label;
    icon = update.busy ? <ProgressView /> : <Image systemName="exclamationmark.triangle" size={13} color={WARN} />;
  } else if (state === 'healthy') {
    label = activityLabel!;
    icon = <ProgressView />;
  } else if (state === 'otherDevice') {
    label = 'Lucid is in use on another device';
    icon = <Image systemName="iphone.and.arrow.forward" size={13} color={WARN} />;
    useHere = true;
  } else if (state === 'connecting') {
    label = 'Connecting to Lucidity…';
    icon = <ProgressView />;
  } else if (state === 'unauthorized') {
    label = 'Not signed in — sign in again';
    icon = <Image systemName="person.crop.circle.badge.exclamationmark" size={13} color={WARN} />;
    retry = true;
  } else {
    label = 'Cannot reach Lucidity — check your phone’s connection';
    icon = <Image systemName="wifi.slash" size={13} color={DANGER} />;
    retry = true;
  }

  return (
    <Animated.View
      entering={FadeInDown.duration(220)}
      exiting={FadeOutUp.duration(180)}
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        top: topInset + GAP,
        left: 16,
        right: 16,
        alignItems: 'center',
      }}>
      <Host matchContents={{ vertical: true }} style={{ alignSelf: 'stretch' }} colorScheme={colorScheme}>
        <HStack
          spacing={6}
          modifiers={[
            padding({ horizontal: 12, vertical: 7 }),
            glassEffect({ glass: { variant: 'regular' }, shape: 'capsule' }),
          ]}>
          {icon}
          <UIText modifiers={[font({ size: 12 })]}>{label}</UIText>
          {useHere ? (
            <Button
              label="Use here"
              onPress={onReconnect}
              modifiers={[buttonStyle('borderless')]}
            />
          ) : null}
          {retry ? (
            <Button
              systemImage="arrow.clockwise"
              onPress={onReconnect}
              modifiers={[buttonStyle('borderless')]}
            />
          ) : null}
        </HStack>
      </Host>
    </Animated.View>
  );
}
