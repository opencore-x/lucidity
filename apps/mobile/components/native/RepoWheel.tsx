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

const ITEM_H = 54;
const TICK_GREEN = '#34C759';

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
    const d = (index * ITEM_H - scrollY.value) / ITEM_H; // 0 = centred on the anchor
    const rotateX = interpolate(d, [-4, 0, 4], [74, 0, -74], Extrapolation.CLAMP);
    const scale = interpolate(Math.abs(d), [0, 3.5], [1, 0.5], Extrapolation.CLAMP);
    const opacity = interpolate(Math.abs(d), [0, 0.6, 3.6], [1, 0.85, 0.1], Extrapolation.CLAMP);
    const translateX = interpolate(Math.abs(d), [0, 4], [0, -36], Extrapolation.CLAMP);
    return { opacity, transform: [{ perspective: 720 }, { translateX }, { rotateX: `${rotateX}deg` }, { scale }] };
  });

  return (
    <Animated.View style={[{ height: ITEM_H, justifyContent: 'center' }, style]}>
      <Pressable onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} hitSlop={8}>
        {active ? <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: TICK_GREEN }} /> : null}
        <Text numberOfLines={1} style={{ color: '#FFFFFF', fontSize: 25, fontWeight: '600', letterSpacing: -0.4 }}>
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
  const scrollY = useSharedValue(0);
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
