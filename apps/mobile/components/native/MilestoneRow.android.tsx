import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { ANDROID_ACCENT } from '@/lib/androidTheme';
import { FONTS } from '@/lib/fonts';
import { useMilestoneProgress } from '@/hooks/useMilestones';
import type { Milestone } from '@lucidity/shared';

const MUTED_GRAY = '#8E8E93';
const DONE_GREEN = '#22C55E';

/**
 * Android twin of the milestone row: the milestone name, a `project · Due date` subtitle, and
 * a progress line (count + bar + percent), with a trailing chevron marking it as navigable.
 *
 * This is the row CONTENT and nothing else. The shim's `Section` already draws the grouped
 * card, the separators and a 16/12 inset around every direct child, so a card or padding here
 * would land on top of that one.
 *
 * The iOS `contentShape(shapes.rectangle())` has no counterpart: a SwiftUI Button hit-tests
 * only where its label draws, a `Pressable`'s whole box is live.
 */
export function MilestoneRow({
  milestone,
  projectName,
  onOpen,
}: {
  milestone: Milestone;
  projectName?: string;
  onOpen: () => void;
}) {
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const { data: progress } = useMilestoneProgress(milestone.id);
  const percent = progress?.percent ?? 0;
  const completed = progress?.completed ?? 0;
  const total = progress?.total ?? 0;

  const due = milestone.dueDate
    ? new Date(milestone.dueDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : null;
  const subtitle = [projectName, due ? `Due ${due}` : null].filter(Boolean).join(' · ');

  // iOS tints the bar blue until it finishes. There is no blue on Android — the palette is
  // seeded from black — so the running bar is the accent (white on dark, black on light) and
  // green is kept for done, which is the one thing the colour actually says.
  const done = percent >= 100;
  const fill = done ? DONE_GREEN : ANDROID_ACCENT[dark ? 'dark' : 'light'];
  const track = dark ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.12)';
  const width = `${Math.max(0, Math.min(100, percent))}%` as const;

  return (
    <Pressable
      onPress={onOpen}
      android_ripple={{ color: dark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.08)' }}
      accessibilityRole="button"
      style={styles.row}>
      <View style={styles.body}>
        <Text style={[styles.title, { color: COLORS[dark ? 'dark' : 'light'].foreground }]}>
          {milestone.name}
        </Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
        {progress && total > 0 ? <View style={styles.progressRow}>
          <Text style={styles.meta}>{`${completed}/${total}`}</Text>
          <View style={[styles.track, { backgroundColor: track }]}>
            <View style={[styles.fill, { width, backgroundColor: fill }]} />
          </View>
          <Text style={styles.meta}>{`${percent}%`}</Text>
        </View> : null}
      </View>
      <SfIcon name="chevron.right" size={13} color={MUTED_GRAY} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  body: { flex: 1, gap: 6 },
  title: { fontFamily: FONTS.semibold, fontSize: 16 },
  subtitle: { fontFamily: FONTS.regular, fontSize: 12, color: MUTED_GRAY },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  meta: { fontFamily: FONTS.regular, fontSize: 12, color: MUTED_GRAY },
  /** Material's determinate linear indicator: a 4dp track with a rounded fill on it. */
  track: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 2 },
});
