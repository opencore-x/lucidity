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

const ITEM_H = 44;
const TICK_GREEN = '#34C759';

// ─────────────── Wheel curve — the knobs to tune ───────────────
const CURVE_X = 130; // px the edge items curl LEFT (↑ = more pronounced arc). This is THE curve dial.
const DRUM_DEG = 80; // 3D tilt of edge items, degrees (↑ = more cylinder/drum look)
const SPREAD = 6; //    rows that fan out each side before the edge (↑ = flatter + more items visible)
const CENTER_SCALE = 1.15; // size of the focused item
const EDGE_SCALE = 0.4; //   size of the far items
// ───────────────────────────────────────────────────────────────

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
    const translateX = -CURVE_X * t * t; //                 quadratic → a real arc (not a faint V)
    const scale = interpolate(t, [0, 1], [CENTER_SCALE, EDGE_SCALE], Extrapolation.CLAMP);
    const opacity = interpolate(t, [0, 0.2, 1], [1, 0.92, 0.05], Extrapolation.CLAMP);
    return { opacity, transform: [{ perspective: 600 }, { translateX }, { rotateX: `${rotateX}deg` }, { scale }] };
  });

  // Left-anchored so items shrink toward the left margin (curl left) instead of drifting right.
  return (
    <Animated.View style={[{ height: ITEM_H, justifyContent: 'center', transformOrigin: 'left center' }, style]}>
      <Pressable onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} hitSlop={8}>
        {active ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: TICK_GREEN }} /> : null}
        <Text numberOfLines={1} style={{ color: '#FFFFFF', fontSize: 24, fontWeight: '600', letterSpacing: -0.4 }}>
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
        contentContainerStyle={{ paddingTop: pad, paddingBottom: pad, paddingLeft: 30 }}>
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
