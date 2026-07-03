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

const ITEM_H = 36;
const TICK_GREEN = '#34C759';

// ─────────────── Curved-arc wheel — tuned knobs ───────────────
const SPREAD = 8; //        rows visible each side of the focus
const DEG_PER_ITEM = 5; //  arc angle per row → edge tilt = SPREAD*DEG_PER_ITEM = 40°. Raise for more wrap.
const TILT_GAIN = 1; //     1 = pure tangent tilt; <1 softens, >1 exaggerates, negative = mirror the slant
const R = 280; //           arc radius px → edge bow ≈ 65px of leftward curve (↑ R = less bow)
const DRUM_PER_ITEM = 0; // 3D cylinder recede per row (0 = flat 2D arc — one clean curve, not two)
const PERSPECTIVE = 900; // 700 = more extreme, 1000 = flatter
const FONT_SIZE = 17; //    small = elegant, more items fit
const PAD_LEFT = 52; //     indent from the left edge
const CENTER_SCALE = 1.0;
const EDGE_SCALE = 0.62; // keep edges readable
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
    const d = (index * ITEM_H - scrollY.value) / ITEM_H; // signed rows from focus (0 = centred)
    const dc = Math.max(-SPREAD, Math.min(SPREAD, d)); //   clamp to the visible fan
    const a = Math.abs(dc) / SPREAD; //                     0 at centre → 1 at the edge

    const theta = dc * DEG_PER_ITEM; //                     arc angle for this row (degrees)
    const rad = (theta * Math.PI) / 180;

    const translateX = -R * (1 - Math.cos(rad)); //         exact circular bow (edges recede left)
    const rotateZ = theta * TILT_GAIN; //                   PROGRESSIVE tangent tilt (odd in d) — the arc
    const rotateX = -dc * DRUM_PER_ITEM; //                 3D cylinder recede
    const scale = interpolate(a, [0, 1], [CENTER_SCALE, EDGE_SCALE], Extrapolation.CLAMP);
    const opacity = interpolate(a, [0, 0.35, 1], [1, 0.9, 0.12], Extrapolation.CLAMP);

    return {
      opacity,
      transform: [
        { perspective: PERSPECTIVE }, // must be first for 3D rotates to render
        { translateX }, //             place on the arc first…
        { rotateX: `${rotateX}deg` }, // …recede in 3D…
        { rotateZ: `${rotateZ}deg` }, // …then the progressive tangent tilt…
        { scale }, //                  …then shrink
      ],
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
