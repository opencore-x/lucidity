import * as React from 'react';
import {
  View,
  Text,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import { useBarReserve } from '@/components/tabbar/barInset';
import { ANDROID_ACCENT } from '@/lib/androidTheme';
import { SfIcon } from '@/lib/icons/sfToLucide';
import {
  arcStyle,
  BUSY_YELLOW,
  FONT_SIZE,
  ITEM_H,
  PAD_LEFT,
  TICK_GREEN,
} from '@/components/native/wheelArc';

/**
 * Android twin of the fan-wheel session picker.
 *
 * THE ARC IS KEPT, and that is a decision rather than an accident of porting. The iOS wheel is
 * not a SwiftUI effect being imitated. It is already React Native and Reanimated, one circle's
 * worth of `translate`/`rotateZ`/`scale` per row, and every one of those transforms is honoured
 * by Android's view system. `transformOrigin` has been cross-platform since RN 0.74 and Android
 * hit-tests through a view's matrix, so the rows stay tappable where they are drawn. Reproducing
 * it costs one shared geometry module (`wheelArc.ts`) and no drawing library at all: no SVG, no
 * Skia, no per-frame path. A plain list would be the honest answer if the arc had to be rebuilt
 * from nothing here, and it doesn't.
 *
 * What the twin is actually for is three things that are genuinely broken or wrong on Android:
 *
 *   1. `contentOffset` on a ScrollView is an iOS-only prop. It is what opens the wheel centred on
 *      the middle of the list, and on Android it does nothing at all: the wheel opens pinned to
 *      the top as a half-arc, which is precisely the layout the comment on `midIndex` says the
 *      centring exists to avoid. Replaced with a `scrollTo` once the content has a size.
 *   2. The detent haptic. See `wheelTick` below: `impactAsync` is a 43ms `Vibrator` waveform on
 *      Android, fired once per row crossed.
 *   3. The dismiss button is a `Host` + SwiftUI glass circle. There is no glass on Android, so it
 *      is a Material filled-tonal icon button instead.
 *
 * Everything else (the geometry, the snap, the dot colours, the position of the dismiss) is
 * shared with iOS on purpose, so a screenshot from either phone describes the same wheel.
 */

// A picker-wheel detent tick, fired each time the scroll crosses into a new row.
//
// NOT `impactAsync`. On Android that goes through `Vibrator`, which expo-haptics' own docs tell
// you not to use for feedback, and a Medium impact there is a 43ms waveform at amplitude 50.
// Tolerable once, but this fires per row crossed, so a fling across the fan leaves the motor
// running almost continuously. `performAndroidHapticsAsync` calls `View.performHapticFeedback`
// instead: a real system haptic that respects the user's touch-feedback setting, and
// `CLOCK_TICK` is literally the constant Android uses for a picker's own detent.
function wheelTick() {
  Haptics.performAndroidHapticsAsync(Haptics.AndroidHaptics.Clock_Tick).catch(() => {
    // best-effort: a device with no vibrator, or feedback switched off, just no-ops
  });
}

/**
 * The wheel is a full-bleed dark overlay in BOTH schemes, so it takes fixed values rather than a
 * scheme branch, the same call `ConnectionToast.android.tsx` makes for its snackbar. Pure black
 * rather than the theme's near-black `background`: the wheel is a scrim over the whole app, and
 * on an OLED panel the floating rows want to sit on nothing at all.
 */
const SCRIM = '#000000';
const WHEEL_FG = '#FFFFFF';
/** Material filled-tonal, expressed on a permanently dark surface. */
const FAB_FILL = 'rgba(255,255,255,0.14)';
const FAB_SIZE = 52;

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
    <Animated.View style={[styles.row, style]}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        // The dot is the only thing that says which session is live and which one is running,
        // and a coloured dot says nothing to TalkBack. Spelling it into the label is the whole
        // fix and it costs a string.
        accessibilityLabel={busy ? `${label}, working` : active ? `${label}, current` : label}
        accessibilityState={{ selected: active }}
        style={styles.press}
        hitSlop={8}>
        {dotColor ? <View style={[styles.dot, { backgroundColor: dotColor }]} /> : null}
        <Text numberOfLines={1} style={styles.label}>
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
  // Always open centred on the MIDDLE of the list so the fan shows in full — items arced both
  // above and below the focus (a whole wheel), not pinned to the top as a half-arc. The active
  // session stays findable by its green dot.
  const midIndex = Math.max(0, Math.floor((items.length - 1) / 2));
  const scrollY = useSharedValue(midIndex * ITEM_H);
  // Row the wheel last ticked on, so onScroll fires one haptic per row crossed, not per frame.
  const lastTickIndex = useSharedValue(midIndex);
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

  // Half the OVERLAY, not half the window. Under edge-to-edge the two differ by the status and
  // navigation bars, and half a window height puts the focused row off the middle of the arc by
  // that difference, which reads as the wheel being subtly mis-centred rather than as an inset
  // bug. The window figure is only the value for the first frame, before layout has an answer.
  const { height: windowHeight } = useWindowDimensions();
  const [overlayHeight, setOverlayHeight] = React.useState(windowHeight);
  const onOverlayLayout = React.useCallback((e: LayoutChangeEvent) => {
    const h = Math.round(e.nativeEvent.layout.height);
    if (h > 0) setOverlayHeight((prev) => (prev === h ? prev : h));
  }, []);
  const pad = Math.max(0, Math.round(overlayHeight / 2 - ITEM_H / 2));
  const insets = useSafeAreaInsets();
  const barReserve = useBarReserve();

  // Centring, the long way round, because `contentOffset` is iOS-only. It has to happen once the
  // content has a size (a `scrollTo` before that is silently clamped to 0), so it hangs off
  // `onContentSizeChange`, and the guard is what stops it yanking the wheel back under the
  // user's thumb every time that fires. Both halves of the key are layout rebuilds rather than
  // scrolls: the list grows when the daemon's repo list lands while the wheel is already open,
  // and the padding settles on the first real measurement.
  const scroller = React.useRef<ScrollView>(null);
  const centerKey = `${items.length}:${pad}`;
  const centeredFor = React.useRef('');
  const onContentSizeChange = React.useCallback(() => {
    if (centeredFor.current === centerKey) return;
    centeredFor.current = centerKey;
    scroller.current?.scrollTo({ y: midIndex * ITEM_H, animated: false });
  }, [centerKey, midIndex]);

  // Sort toggle (Random / A–Z) is parked on both platforms: the state, the memo and the
  // segmented control are commented out in `RepoWheel.tsx`. Nothing is rendered for it here:
  // the iOS file keeps an empty absolutely-positioned header row where it used to sit, and an
  // empty view is not worth twinning.

  return (
    <View style={[StyleSheet.absoluteFill, styles.scrim]} onLayout={onOverlayLayout}>
      <Animated.ScrollView
        ref={scroller}
        onScroll={onScroll}
        onContentSizeChange={onContentSizeChange}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        snapToInterval={ITEM_H}
        decelerationRate="fast"
        // The stretch/glow at the ends fights a control that is meant to read as a dial with a
        // fixed travel. iOS gets this for free by not having it.
        overScrollMode="never"
        contentContainerStyle={{ paddingTop: pad, paddingBottom: pad, paddingLeft: PAD_LEFT }}>
        {items.map((it, i) => (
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

      {/* Dismiss, bottom-right for one-handed reach, chevron-down instead of ✕. Position is the
          iOS one unchanged: `BAR_RESERVED` is the tab bar's footprint above the home indicator,
          so this clears its top edge rather than landing on it. Hidden when there are no open
          tabs: the wheel is the root, so there's nowhere to dismiss to. */}
      {dismissible ? (
        <Pressable
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Close session picker"
          // Borderless with a radius: an unbounded ripple on a round button spills into a square,
          // which is the tell that a control was ported without being looked at.
          android_ripple={{ color: '#FFFFFF22', borderless: true, radius: FAB_SIZE / 2 }}
          style={[styles.fab, { bottom: barReserve + 52 }]}>
          <SfIcon name="chevron.down" size={22} color={ANDROID_ACCENT.dark} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { backgroundColor: SCRIM },
  row: { height: ITEM_H, justifyContent: 'center', transformOrigin: 'left center' },
  press: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  label: { color: WHEEL_FG, fontSize: FONT_SIZE, fontWeight: '600', letterSpacing: -0.2 },
  fab: {
    position: 'absolute',
    right: 20,
    zIndex: 3,
    width: FAB_SIZE,
    height: FAB_SIZE,
    borderRadius: FAB_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    // No `overflow: 'hidden'` and no `elevation`, which a Material FAB would normally carry.
    // A borderless ripple is already bounded by its `radius`, and RN layers the ripple over this
    // background rather than replacing it, so the clip buys nothing; an elevation shadow falls on
    // a pure black scrim and is simply invisible. Tonal fill is the whole button.
    backgroundColor: FAB_FILL,
  },
});
