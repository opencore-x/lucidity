import * as React from 'react';
import { View, Text, Pressable, Dimensions, StyleSheet } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import { Host, Button, Image } from '@expo/ui/swift-ui';
import { buttonStyle, frame, glassEffect } from '@/lib/ui/modifiers';
import { useChromeInsets } from '@/components/tabbar/chrome';
import {
  arcStyle,
  BUSY_YELLOW,
  FONT_SIZE,
  ITEM_H,
  PAD_LEFT,
  TICK_GREEN,
} from '@/components/native/wheelArc';

// A picker-wheel detent tick, fired each time the scroll crosses into a new row. Medium impact —
// Heavy read as too strong per row on a fast fling; this is one notch softer while still giving
// the wheel a firm, physical-dial detent.
function wheelTick() {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {
    // best-effort — a device without a Taptic Engine just no-ops
  });
}

/**
 * The fan-wheel session picker (M6 #284): a curved "cylinder" list of sessions —
 * Lucid + one per allowlisted repo. Each item's rotateX / scale / opacity / x-shift
 * is driven by its distance from the scroll centre, so the list bends around an arc.
 * First cut — the feel gets tuned over device passes. Random/A–Z reorders; search is a
 * fast-follow. With only a repo or two the fan is sparse (add repos to see the full arc).
 */

// Geometry, the status dot colours and the per-row arc transform all live in
// `wheelArc.ts` — shared with `RepoWheel.android.tsx`, which cannot import this file by name.
// `R` there is derived from `ITEM_H` and the degrees per row, so a second copy of these numbers
// is the one thing that reliably breaks the wheel.

export interface WheelItemData {
  id: string; // '' = Chat
  label: string;
}

function Item({
  index,
  scrollY,
  label,
  active,
  busy,
  onPress,
}: {
  index: number;
  scrollY: SharedValue<number>;
  label: string;
  active: boolean;
  busy: boolean;
  onPress: () => void;
}) {
  const dotColor = busy ? BUSY_YELLOW : active ? TICK_GREEN : null;
  const style = useAnimatedStyle(() =>
    // signed rows from focus (0 = centred)
    arcStyle((index * ITEM_H - scrollY.value) / ITEM_H)
  );

  // transformOrigin puts the pivot at the row's LEFT edge: rotateZ fans the text
  // around the exact point that translateX/Y pinned to the circle, and scale
  // shrinks toward it. Default centre-pivot rotation swings the left edge by
  // (w/2)·sinθ (~±96px at the 40° edges) — the hidden second curve.
  return (
    <Animated.View
      style={[{ height: ITEM_H, justifyContent: 'center', transformOrigin: 'left center' }, style]}>
      <Pressable
        onPress={onPress}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}
        hitSlop={8}>
        {dotColor ? (
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dotColor }} />
        ) : null}
        <Text
          numberOfLines={1}
          style={{ color: '#FFFFFF', fontSize: FONT_SIZE, fontWeight: '600', letterSpacing: -0.2 }}>
          {label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

export function RepoWheel({
  items,
  active,
  busy,
  onPick,
  onClose,
  dismissible = true,
}: {
  items: WheelItemData[];
  active: string;
  busy?: string[]; // session ids with an unseen finished reply → yellow dot
  onPick: (id: string) => void;
  onClose: () => void;
  dismissible?: boolean; // false when there are no open tabs — the wheel is the root, so no dismiss
}) {
  // Open centred on the active session so it isn't top-heavy (items fan above + below).
  // But if the active session sits within the fan's edge zone (e.g. the default
  // "Lucid" session at index 0 on first launch), centering ON it pins the wheel to
  // one end with nothing to fan out on the other side — fall back to the middle of
  // the list instead, so the arc reads well the very first time it opens.
  // Always open centred on the MIDDLE of the list so the fan shows in full — items
  // arced both above and below the focus (a whole wheel), not pinned to the top as a
  // half-arc. The active session stays findable by its green dot.
  const midIndex = Math.max(0, Math.floor((items.length - 1) / 2));
  const scrollY = useSharedValue(midIndex * ITEM_H);
  // Row the wheel last ticked on, so onScroll fires one haptic per row crossed, not per frame.
  const lastTickIndex = useSharedValue(midIndex);
  // Keep the shared scroll value in sync when the list size changes — repos can load
  // while the wheel is already open (e.g. the daemon reconnects); the ScrollView is
  // re-keyed below on `items.length` so it re-applies the centred contentOffset.
  React.useEffect(() => {
    scrollY.value = midIndex * ITEM_H;
    lastTickIndex.value = midIndex;
  }, [midIndex]); // eslint-disable-line react-hooks/exhaustive-deps
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.value = e.contentOffset.y;
    // Tick once per row the focus crosses. `onScroll` runs on the UI thread, so hop back to JS
    // with `scheduleOnRN` to invoke the native haptics module.
    const idx = Math.round(e.contentOffset.y / ITEM_H);
    if (idx !== lastTickIndex.value) {
      lastTickIndex.value = idx;
      scheduleOnRN(wheelTick);
    }
  });
  const { height } = Dimensions.get('window');
  const pad = height / 2 - ITEM_H / 2;
  const insets = useSafeAreaInsets();
  const chrome = useChromeInsets();

  // Sort toggle (Random / A–Z) hidden for now — restore this state + memo and the segmented
  // control in the header below to bring it back.
  // const [sort, setSort] = React.useState<'random' | 'az'>('random');
  // const ordered = React.useMemo(() => {
  //   if (sort === 'az') return [...items].sort((a, b) => a.label.localeCompare(b.label));
  //   return items;
  // }, [items, sort]);
  const ordered = items;

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: '#000000' }]}>
      <View
        style={{
          position: 'absolute',
          top: 62,
          left: 0,
          right: 0,
          zIndex: 2,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'flex-end',
          paddingHorizontal: 20,
        }}>
        {/* Sort toggle (Random / A–Z) hidden for now:
        <View style={{ flexDirection: 'row', backgroundColor: '#1C1C1E', borderRadius: 18, padding: 3 }}>
          {(['random', 'az'] as const).map((s) => (
            <Pressable
              key={s}
              onPress={() => setSort(s)}
              style={{ paddingHorizontal: 14, paddingVertical: 6, borderRadius: 15, backgroundColor: sort === s ? '#3A3A3C' : 'transparent' }}>
              <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '600' }}>{s === 'random' ? 'Random' : 'A–Z'}</Text>
            </Pressable>
          ))}
        </View>
        */}
      </View>

      <Animated.ScrollView
        key={items.length}
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        snapToInterval={ITEM_H}
        decelerationRate="fast"
        contentOffset={{ x: 0, y: midIndex * ITEM_H }}
        contentContainerStyle={{ paddingTop: pad, paddingBottom: pad, paddingLeft: PAD_LEFT }}>
        {ordered.map((it, i) => (
          <Item
            key={it.id || 'chat'}
            index={i}
            scrollY={scrollY}
            label={it.label}
            active={active === it.id}
            busy={!!busy?.includes(it.id)}
            onPress={() => onPick(it.id)}
          />
        ))}
      </Animated.ScrollView>

      {/* Liquid-glass dismiss — bottom-right for one-handed reach. Chevron-down instead of ✕.
          Lifted clear of the tab bar: it floats over the wheel at bottom:0, and its right-side
          Lucid FAB sits exactly where this button would land at insets.bottom + 20, hiding it.
          `chrome.bottom` is the bar's footprint above the home indicator, so this clears its top edge.
          Hidden when there are no open tabs: the wheel is the root, so there's nowhere to dismiss to. */}
      {dismissible ? (
        <View
          style={{
            position: 'absolute',
            right: 20,
            bottom: insets.bottom + chrome.bottom + 52,
            zIndex: 3,
          }}>
          <Host matchContents colorScheme="dark">
            <Button
              onPress={onClose}
              modifiers={[
                buttonStyle('plain'),
                frame({ width: 52, height: 52 }),
                glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' }),
              ]}>
              <Image systemName="chevron.down" size={22} color="#FFFFFF" />
            </Button>
          </Host>
        </View>
      ) : null}
    </View>
  );
}
