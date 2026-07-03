import * as React from 'react';
import { View, Text, Pressable, Dimensions, StyleSheet } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  interpolate,
  Extrapolation,
  type SharedValue,
} from 'react-native-reanimated';
import { X } from 'lucide-react-native';

/**
 * The fan-wheel session picker (M6 #284): a curved "cylinder" list of sessions —
 * 💬 Chat + one per allowlisted repo. Each item's rotateX / scale / opacity / x-shift
 * is driven by its distance from the scroll centre, so the list bends around an arc.
 * First cut — the feel gets tuned over device passes. Random/A–Z reorders; search is a
 * fast-follow. With only a repo or two the fan is sparse (add repos to see the full arc).
 */

const ITEM_H = 38;
const TICK_GREEN = '#34C759';

// ─────────────── Wheel look — the knobs to tune ───────────────
const TILT_DEG = -12; //  ← THE angle. A constant slant on EVERY item (flip sign to tilt the other way).
const CURVE_X = 42; //     px of gentle left bow toward the edges (subtle — the tilt does the work)
const DRUM_DEG = 52; //    3D cylinder recede at top/bottom (↑ = more drum)
const SPREAD = 8; //       rows visible each side of the focus (↑ = smaller-feeling, more items)
const FONT_SIZE = 18; //   text size (small = elegant, more items fit)
const PAD_LEFT = 52; //    indent from the left edge (items sit away from the edge)
const CENTER_SCALE = 1.0;
const EDGE_SCALE = 0.5;
// ──────────────────────────────────────────────────────────────

export interface WheelItemData {
  id: string; // '' = Chat
  label: string;
}

function Item({
  index,
  scrollY,
  label,
  active,
  onPress,
}: {
  index: number;
  scrollY: SharedValue<number>;
  label: string;
  active: boolean;
  onPress: () => void;
}) {
  const style = useAnimatedStyle(() => {
    const d = (index * ITEM_H - scrollY.value) / ITEM_H; // rows from the focus (0 = centred)
    const t = Math.min(Math.abs(d) / SPREAD, 1); //         0 at centre → 1 at the edge
    const rotateX = interpolate(d, [-SPREAD, 0, SPREAD], [DRUM_DEG, 0, -DRUM_DEG], Extrapolation.CLAMP);
    const translateX = -CURVE_X * t * t; //                 gentle left bow toward the edges
    const scale = interpolate(t, [0, 1], [CENTER_SCALE, EDGE_SCALE], Extrapolation.CLAMP);
    const opacity = interpolate(t, [0, 0.25, 1], [1, 0.85, 0.05], Extrapolation.CLAMP);
    // rotateZ is CONSTANT → every item (including the focused one) sits at the same slant.
    return {
      opacity,
      transform: [{ perspective: 800 }, { translateX }, { rotateX: `${rotateX}deg` }, { rotateZ: `${TILT_DEG}deg` }, { scale }],
    };
  });

  return (
    <Animated.View style={[{ height: ITEM_H, justifyContent: 'center' }, style]}>
      <Pressable onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} hitSlop={8}>
        {active ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: TICK_GREEN }} /> : null}
        <Text numberOfLines={1} style={{ color: '#FFFFFF', fontSize: FONT_SIZE, fontWeight: '600', letterSpacing: -0.2 }}>
          {label}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

export function RepoWheel({
  items,
  active,
  onPick,
  onClose,
}: {
  items: WheelItemData[];
  active: string;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  // Open centred on the active session so it isn't top-heavy (items fan above + below).
  const initialIndex = React.useMemo(() => Math.max(0, items.findIndex((it) => it.id === active)), []); // eslint-disable-line react-hooks/exhaustive-deps
  const scrollY = useSharedValue(initialIndex * ITEM_H);
  const onScroll = useAnimatedScrollHandler((e) => {
    scrollY.value = e.contentOffset.y;
  });
  const { height } = Dimensions.get('window');
  const pad = height / 2 - ITEM_H / 2;

  const [sort, setSort] = React.useState<'random' | 'az'>('random');
  const ordered = React.useMemo(() => {
    if (sort === 'az') return [...items].sort((a, b) => a.label.localeCompare(b.label));
    return items;
  }, [items, sort]);

  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: '#000000' }]}>
      <View style={{ position: 'absolute', top: 62, left: 0, right: 0, zIndex: 2, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20 }}>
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
        <Pressable onPress={onClose} hitSlop={14}>
          <X size={22} color="#FFFFFF" />
        </Pressable>
      </View>

      <Animated.ScrollView
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsVerticalScrollIndicator={false}
        snapToInterval={ITEM_H}
        decelerationRate="fast"
        contentOffset={{ x: 0, y: initialIndex * ITEM_H }}
        contentContainerStyle={{ paddingTop: pad, paddingBottom: pad, paddingLeft: PAD_LEFT }}>
        {ordered.map((it, i) => (
          <Item
            key={it.id || 'chat'}
            index={i}
            scrollY={scrollY}
            label={it.label}
            active={active === it.id}
            onPress={() => onPick(it.id)}
          />
        ))}
      </Animated.ScrollView>
    </View>
  );
}
