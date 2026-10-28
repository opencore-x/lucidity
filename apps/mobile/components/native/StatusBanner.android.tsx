import * as React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { ANDROID_ACCENT } from '@/lib/androidTheme';
import type { ConnState } from './connState';
import { useComputerUpdates } from '@/hooks/useComputerUpdates';
import { computerUpdateNotice } from '@/lib/computer-update-notice';

// Shared with the iOS file rather than copied — see connState.ts. Re-exported here too so the
// two modules present the same names on both platforms; a twin that exports less than the file
// it replaces hands every caller `undefined` at the point of use.
export { connStateOf, useStableConnState, type ConnState } from './connState';

// Status colours, not accents: amber means "degraded", red means "broken", and that reading is
// the same in any palette. They keep the iOS values so a screenshot from either phone describes
// the same fault. Everything else here comes from `ANDROID_ACCENT`.
const WARN = '#FF9F0A';
const DANGER = '#FF6B6B';

// Material's inverse surface. A snackbar is dark in a light theme too, which is why this is a
// fixed pair rather than a scheme branch — same as `components/Toast.android.tsx`, and the two
// are the app's only transient bars so they should not disagree.
const BAR_BG = '#2A2A2E';
const BAR_FG = '#FFFFFF';

// Gap below the nav bar. The banner rides at the top, centered, so it stays clear of the
// composer — a taller/stacked composer or the keyboard can't collide with it.
const GAP = 8;

/**
 * Android status banner for connection state and worktree progress.
 *
 * Material's snackbar rather than the iOS glass capsule. There is no glass on Android and no way
 * to fake it, so this is an elevated inverse surface, which is the same idea in the local
 * language: something transient floating above the content. It keeps the iOS position (top,
 * under the nav bar) because the reason for it is the composer, not the platform.
 *
 * The `colorScheme` prop is deliberately not read. A Material snackbar draws on the inverse
 * surface in both themes, so the bar is dark either way and its action takes the dark-scheme
 * accent; the prop stays in the signature so both platforms take the same props.
 */
export function StatusBanner({
  state,
  activityLabel,
  machine,
  topInset,
  onReconnect,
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
    icon = update.busy ? <ActivityIndicator size="small" color={BAR_FG} /> : <SfIcon name="exclamationmark.triangle" size={16} color={WARN} />;
  } else if (state === 'healthy') {
    label = activityLabel!;
    icon = <ActivityIndicator size="small" color={BAR_FG} />;
  } else if (state === 'otherDevice') {
    label = 'Lucid is in use on another device';
    icon = <SfIcon name="iphone.and.arrow.forward" size={16} color={WARN} />;
    useHere = true;
  } else if (state === 'connecting') {
    label = 'Connecting to Lucidity…';
    icon = <ActivityIndicator size="small" color={BAR_FG} />;
  } else if (state === 'unauthorized') {
    label = 'Not signed in — sign in again';
    icon = <SfIcon name="person.crop.circle.badge.exclamationmark" size={16} color={WARN} />;
    retry = true;
  } else {
    label = 'Cannot reach Lucidity — check your phone’s connection';
    icon = <SfIcon name="wifi.slash" size={16} color={DANGER} />;
    retry = true;
  }

  return (
    <Animated.View
      entering={FadeInDown.duration(220)}
      exiting={FadeOutUp.duration(180)}
      pointerEvents="box-none"
      style={[styles.wrap, { top: topInset + GAP }]}>
      <View style={styles.bar}>
        <View style={styles.icon}>{icon}</View>
        <Text style={styles.message} numberOfLines={2}>
          {label}
        </Text>
        {useHere ? (
          <Pressable
            onPress={onReconnect}
            accessibilityRole="button"
            android_ripple={{ color: '#FFFFFF22' }}
            style={styles.action}
            // Material's own minimum, and this is the control someone reaches for the moment
            // they notice the bar.
            hitSlop={12}>
            <Text style={styles.actionText}>Use here</Text>
          </Pressable>
        ) : null}
        {retry ? (
          <Pressable
            onPress={onReconnect}
            accessibilityRole="button"
            accessibilityLabel="Reconnect"
            // Borderless with a radius: an unbounded ripple on a round icon button spills into
            // a square, which is the tell that a control was ported without being looked at.
            android_ripple={{ color: '#FFFFFF22', borderless: true, radius: 20 }}
            style={styles.retry}
            hitSlop={12}>
            <SfIcon name="arrow.clockwise" size={18} color={ANDROID_ACCENT.dark} />
          </Pressable>
        ) : null}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, alignItems: 'stretch' },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: BAR_BG,
    borderRadius: 16,
    paddingLeft: 14,
    paddingRight: 8,
    paddingVertical: 10,
    elevation: 6,
  },
  // A fixed box so the leading slot is the same width whether it holds a glyph or the spinner,
  // and the label doesn't shift by a couple of points as the state changes.
  icon: { width: 20, alignItems: 'center', justifyContent: 'center' },
  message: { flex: 1, color: BAR_FG, fontSize: 13 },
  action: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 10 },
  actionText: { color: ANDROID_ACCENT.dark, fontSize: 14, fontWeight: '600' },
  retry: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
