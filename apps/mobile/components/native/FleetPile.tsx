import * as React from 'react';
import { View, Text, Pressable, StyleSheet, Alert } from 'react-native';
import Animated, {
  FadeOut,
  LinearTransition,
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  withDelay,
} from 'react-native-reanimated';
import Svg, { Path, Defs, LinearGradient, Stop } from 'react-native-svg';
import type { WorkerStatus } from '@lucidity/shared';
import type { WorkerLane } from '@/hooks/useFleet';

/**
 * The Squad pile — the stacked, tapered "receipt stack" of workers, drawn in React Native + SVG so
 * it can do what @expo/ui SwiftUI can't: a real tapered-trapezoid card silhouette and an overlapping
 * pile. It's hosted inside the Code screen's SwiftUI chat via `<RNHostView>` (see FleetBoard), sized
 * to its own content (matchContents) so the SwiftUI ScrollView scrolls the whole pile — no nested
 * scroll. Running workers ride the front as colored glass cards; grey "ready" slots sit behind them.
 */

export const CARD_H = 150; // full card height
export const PEEK = 92; // how much of a card shows before the next covers it
const RADIUS = 24; // corner radius (locked with Ankit)
const TAPER = 0.035; // bottom inset as a fraction of width — the tapered silhouette

const STATUS_META: Record<WorkerStatus, { label: string; color: string }> = {
  queued: { label: 'READY', color: '#9ca3af' },
  working: { label: 'WORKING', color: '#0a84ff' },
  review: { label: 'REVIEW', color: '#f59e0b' },
  merged: { label: 'DELIVERED', color: '#22c55e' },
  blocked: { label: 'NEEDS YOU', color: '#ef4444' },
  failed: { label: 'NEEDS YOU', color: '#ef4444' },
};

/** Signature tint per worker (cycled by lane index), kept from the reference stack. */
const TINTS: [string, string, string][] = [
  ['#4b53ff', '#7a3bd6', '#3a2a8a'],
  ['#ff7a1a', '#e0452f', '#7a1d3a'],
  ['#3d6bff', '#5b8bff', '#2b3a8a'],
  ['#12b877', '#0e9c6a', '#0a5a3a'],
  ['#ff5c8a', '#f0567a', '#8a2d4a'],
];

const ADDED = '#8effa3';
const REMOVED = '#ff9db0';

// Inactive "ready" slots have no signature tint, so they take the surface color — light grey in
// light mode, near-black in dark. Active worker cards keep their vivid glass tints in both modes.
const GHOST: Record<
  'light' | 'dark',
  {
    fill: [string, string, string];
    sheen: number;
    rim: string;
    label: string;
    title: string;
    subtitle: string;
    chipBg: string;
  }
> = {
  dark: {
    fill: ['#1c2029', '#171b23', '#12151c'],
    sheen: 0.08,
    rim: 'rgba(255,255,255,0.16)',
    label: 'rgba(255,255,255,0.5)',
    title: 'rgba(255,255,255,0.82)',
    subtitle: 'rgba(255,255,255,0.42)',
    chipBg: 'rgba(0,0,0,0.28)',
  },
  light: {
    fill: ['#ffffff', '#fbfcfe', '#f2f5f9'],
    sheen: 0,
    rim: 'rgba(0,0,0,0.14)',
    label: 'rgba(0,0,0,0.45)',
    title: 'rgba(0,0,0,0.62)',
    subtitle: 'rgba(0,0,0,0.4)',
    chipBg: 'rgba(0,0,0,0.06)',
  },
};

type Pt = [number, number];
const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const len = (v: Pt) => Math.hypot(v[0], v[1]) || 1;

/** A polygon with each sharp corner replaced by a quadratic curve — the rounded tapered trapezoid. */
function roundedPath(pts: Pt[], r: number): string {
  const n = pts.length;
  let d = '';
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n]!;
    const p1 = pts[i]!;
    const p2 = pts[(i + 1) % n]!;
    const e1 = sub(p0, p1);
    const e2 = sub(p2, p1);
    const rr = Math.min(r, len(e1) / 2, len(e2) / 2);
    const u1: Pt = [e1[0] / len(e1), e1[1] / len(e1)];
    const u2: Pt = [e2[0] / len(e2), e2[1] / len(e2)];
    const a: Pt = [p1[0] + u1[0] * rr, p1[1] + u1[1] * rr];
    const b: Pt = [p1[0] + u2[0] * rr, p1[1] + u2[1] * rr];
    d += `${i === 0 ? 'M' : 'L'} ${a[0]} ${a[1]} Q ${p1[0]} ${p1[1]} ${b[0]} ${b[1]} `;
  }
  return d + 'Z';
}

function taperPath(w: number, h: number): string {
  const inset = w * TAPER;
  return roundedPath(
    [
      [0, 0],
      [w, 0],
      [w - inset, h],
      [inset, h],
    ],
    RADIUS
  );
}

const SPRING = { damping: 16, stiffness: 150, mass: 0.9 } as const;
// A new card rises + fades + settles into the pile — the "a task became a worker" beat. On first
// mount every card runs this, staggered by index, for a soft cascade reveal.
function makeEnter(index: number) {
  return () => {
    'worklet';
    const delay = Math.min(index, 6) * 32;
    return {
      initialValues: { opacity: 0, transform: [{ translateY: 26 }, { scale: 0.94 }] },
      animations: {
        opacity: withDelay(delay, withTiming(1, { duration: 280 })),
        transform: [
          { translateY: withDelay(delay, withSpring(0, SPRING)) },
          { scale: withDelay(delay, withSpring(1, SPRING)) },
        ],
      },
    };
  };
}
// Cards spring to new slots when the pile grows/shrinks (a worker spawns, a ghost is consumed).
const PILE_LAYOUT = LinearTransition.springify().damping(18).stiffness(160);

type Item = { kind: 'worker'; lane: WorkerLane } | { kind: 'ghost'; slot: number };

/**
 * Getting a worker off the board is one tap on its own card, then a confirm. It used to be a
 * long-press action sheet; a sheet is a lot of ceremony for a single destructive row, and the
 * affordance was invisible until you found it by accident.
 */
function confirmDelete(lane: WorkerLane, onDelete: (workerId: string) => void) {
  Alert.alert(
    `Delete ${lane.title}?`,
    lane.status === 'working'
      ? 'It’s still working. Deleting stops the run and takes it off the board.'
      : 'It comes off the board. Its branch and worktree stay on the Mac.',
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => onDelete(lane.workerId) },
    ]
  );
}

// A small glyph with a target much bigger than itself: 15pt of ink, ~39pt of touch once the slop
// is counted, which is about as close to the 44pt minimum as this row has room for.
const TRASH_GLYPH = 15;
const TRASH_SLOP = 12;

/**
 * A trash drawn inline rather than an SF Symbol: the pile is React Native inside the board's
 * `RNHostView`, and an `@expo/ui` Image is a SwiftUI view — mounting one in an RN tree red-screens
 * the app. react-native-svg is already here for the card silhouette.
 */
function TrashGlyph({ color }: { color: string }) {
  return (
    <Svg width={TRASH_GLYPH} height={TRASH_GLYPH} viewBox="0 0 24 24">
      <Path d="M4 6.5h16" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" />
      <Path
        d="M6.5 6.5V20a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2V6.5"
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M9.5 6.5V4.5a1.5 1.5 0 0 1 1.5-1.5h2a1.5 1.5 0 0 1 1.5 1.5v2"
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function FleetPile({
  workers,
  ghosts,
  width,
  scheme,
  onSelect,
  onDelete,
}: {
  workers: WorkerLane[];
  ghosts: number;
  width: number;
  scheme: 'light' | 'dark';
  onSelect: (workerId: string) => void;
  /** Take a worker off the board from the trash on its card, without opening it first. */
  onDelete?: (workerId: string) => void;
}) {
  const items: Item[] = [
    ...workers.map((lane): Item => ({ kind: 'worker', lane })),
    ...Array.from(
      { length: ghosts },
      (_, g): Item => ({ kind: 'ghost', slot: workers.length + g + 1 })
    ),
  ];
  const height = Math.max(CARD_H, (items.length - 1) * PEEK + CARD_H);

  return (
    <View style={{ width, height }}>
      {items.map((it, i) => (
        <Card
          key={it.kind === 'worker' ? it.lane.workerId : `ghost-${it.slot}`}
          item={it}
          index={i}
          width={width}
          scheme={scheme}
          onPress={it.kind === 'worker' ? () => onSelect(it.lane.workerId) : undefined}
          onDelete={
            it.kind === 'worker' && onDelete ? () => confirmDelete(it.lane, onDelete) : undefined
          }
        />
      ))}
    </View>
  );
}

function Card({
  item,
  index,
  width,
  scheme,
  onPress,
  onDelete,
}: {
  item: Item;
  index: number;
  width: number;
  scheme: 'light' | 'dark';
  onPress?: () => void;
  /** Present on a real worker, absent on a "ready" slot — nothing to delete there. */
  onDelete?: () => void;
}) {
  const d = React.useMemo(() => taperPath(width, CARD_H), [width]);
  const ghost = item.kind === 'ghost';
  const tint = TINTS[index % TINTS.length]!;
  const g = GHOST[scheme];
  const meta = ghost ? STATUS_META.queued : STATUS_META[item.lane.status];

  const label = `Worker ${index + 1}`;
  const title = ghost ? 'Ready to be assigned' : item.lane.title;
  const subtitle = ghost ? 'Send a task and it becomes this worker.' : subtitleFor(item.lane);
  const stat = ghost ? undefined : item.lane.diffStat;

  // Tap-lift: the card rises + swells a touch under the finger, then springs back.
  const lift = useSharedValue(0);
  const liftStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: lift.value * -6 }, { scale: 1 + lift.value * 0.03 }],
  }));

  return (
    <Animated.View
      style={{
        position: 'absolute',
        top: index * PEEK,
        left: 0,
        width,
        height: CARD_H,
        zIndex: index,
      }}
      entering={makeEnter(index)}
      exiting={FadeOut.duration(160)}
      layout={PILE_LAYOUT}>
      <Pressable
        onPress={onPress}
        onPressIn={() => {
          lift.value = withSpring(1, SPRING);
        }}
        onPressOut={() => {
          lift.value = withSpring(0, SPRING);
        }}>
        <Animated.View style={[{ width, height: CARD_H }, liftStyle]}>
          <Svg width={width} height={CARD_H} style={StyleSheet.absoluteFill}>
            <Defs>
              <LinearGradient id={`tint${index}`} x1="10%" y1="0%" x2="70%" y2="100%">
                <Stop offset="0" stopColor={ghost ? g.fill[0] : tint[0]} />
                <Stop offset="0.6" stopColor={ghost ? g.fill[1] : tint[1]} />
                <Stop offset="1" stopColor={ghost ? g.fill[2] : tint[2]} />
              </LinearGradient>
              <LinearGradient id={`sheen${index}`} x1="50%" y1="0%" x2="50%" y2="46%">
                <Stop offset="0" stopColor="#ffffff" stopOpacity={ghost ? g.sheen : 0.34} />
                <Stop offset="1" stopColor="#ffffff" stopOpacity={0} />
              </LinearGradient>
              <LinearGradient id={`rim${index}`} x1="50%" y1="0%" x2="50%" y2="100%">
                <Stop offset="0" stopColor="#ffffff" stopOpacity={0.6} />
                <Stop offset="0.5" stopColor="#ffffff" stopOpacity={0.14} />
                <Stop offset="1" stopColor="#ffffff" stopOpacity={0.28} />
              </LinearGradient>
            </Defs>
            <Path d={d} fill={`url(#tint${index})`} />
            <Path d={d} fill={`url(#sheen${index})`} />
            <Path
              d={d}
              stroke={ghost ? g.rim : `url(#rim${index})`}
              strokeWidth={1.2}
              fill="none"
            />
          </Svg>
          {/* `box-none`, not `none`: the block still isn't a target itself, so a tap on the title
              opens the worker as before — but the trash inside it can take its own touch. */}
          <View style={styles.body} pointerEvents="box-none">
            <View style={styles.idline}>
              <Text
                numberOfLines={1}
                style={[styles.branch, { color: ghost ? g.label : 'rgba(255,255,255,0.9)' }]}>
                {label}
              </Text>
              <View style={{ flex: 1 }} />
              <Chip label={meta.label} color={meta.color} bg={ghost ? g.chipBg : undefined} />
              {/* On the id line rather than lower down for one reason: every card but the last is
                  covered from PEEK onward, so anything below that row is reachable on the front
                  card alone. Up here it's live on every worker in the pile. */}
              {onDelete ? (
                <Pressable
                  onPress={onDelete}
                  hitSlop={TRASH_SLOP}
                  accessibilityRole="button"
                  accessibilityLabel={`Delete ${title}`}
                  style={styles.trash}>
                  <TrashGlyph color="rgba(255,255,255,0.85)" />
                </Pressable>
              ) : null}
            </View>
            <Text numberOfLines={1} style={[styles.title, ghost && { color: g.title }]}>
              {title}
            </Text>
            <View style={styles.subrow}>
              <Text
                numberOfLines={1}
                style={[styles.subtitle, { color: ghost ? g.subtitle : 'rgba(255,255,255,0.85)' }]}>
                {subtitle}
              </Text>
              {stat ? (
                <View style={styles.stat}>
                  <Text style={[styles.statText, { color: ADDED }]}>+{stat.added}</Text>
                  <Text style={[styles.statText, { color: REMOVED }]}>−{stat.removed}</Text>
                </View>
              ) : !ghost && item.lane.prUrl ? (
                <Text style={styles.pr}>PR ↗</Text>
              ) : null}
            </View>
          </View>
        </Animated.View>
      </Pressable>
    </Animated.View>
  );
}

function Chip({ label, color, bg }: { label: string; color: string; bg?: string }) {
  return (
    <View style={[styles.chip, bg ? { backgroundColor: bg } : null]}>
      <View style={[styles.dot, { backgroundColor: color }]} />
      <Text style={[styles.chipText, { color }]}>{label}</Text>
    </View>
  );
}

function subtitleFor(lane: WorkerLane): string {
  if (lane.detail) return lane.detail;
  if (lane.status === 'review' && !lane.diff && !lane.diffStat)
    return 'Scoped only — open it and say “go ahead”';
  if (lane.status === 'merged') return 'Delivered';
  return lane.brief.split('\n')[0] || ' ';
}

const styles = StyleSheet.create({
  body: { position: 'absolute', top: 14, left: 16, right: 16 },
  idline: { flexDirection: 'row', alignItems: 'center' },
  branch: {
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
    marginRight: 8,
  },
  title: { fontSize: 18, fontWeight: '800', color: '#ffffff', marginTop: 5, letterSpacing: -0.2 },
  subrow: { flexDirection: 'row', alignItems: 'center', marginTop: 3 },
  subtitle: { fontSize: 13, flexShrink: 1 },
  stat: { flexDirection: 'row', marginLeft: 8 },
  statText: { fontSize: 12, fontWeight: '600', marginLeft: 4 },
  pr: { fontSize: 12, fontWeight: '600', color: '#ffffff', marginLeft: 8 },
  trash: { marginLeft: 8 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.28)',
  },
  dot: { width: 6, height: 6, borderRadius: 3, marginRight: 5 },
  chipText: { fontSize: 10, fontWeight: '800', letterSpacing: 0.3 },
});
