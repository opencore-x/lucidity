import * as React from 'react';
import { Text, View } from 'react-native';
import {
  habitContributionSummary,
  habitContributionWeeks,
  studioLocalDate,
  type StudioHabit,
} from '@lucidity/shared';
import { FONTS } from '@/lib/fonts';
import { ContributionGrid } from './contribution-grid';
import { HabitGlyph } from './habit-icon-picker';

const dateLabel = (day: string) =>
  new Date(day + 'T12:00:00Z').toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

export function HabitContributionFront({
  habit,
  today,
  timeZone,
  colors,
}: {
  habit: StudioHabit;
  today: string;
  timeZone: string;
  colors: {
    foreground: string;
    muted: string;
    accent: string;
    unlogged: string;
    unavailable: string;
  };
}) {
  const [width, setWidth] = React.useState(306);
  const [selected, setSelected] = React.useState(today);
  const summary = habitContributionSummary(habit, today, timeZone);
  const weeks = habitContributionWeeks(
    habit.history?.days ?? habit.days,
    today,
    summary?.start ?? studioLocalDate(new Date(habit.createdAt), timeZone)
  );
  const days = weeks.flat();
  const selection =
    days.find((day) => day.day === selected && day.state !== 'unavailable') ??
    days.find((day) => day.today)!;
  const compact = width < 285;
  const month = (day: string) =>
    new Date(day + 'T12:00:00Z').toLocaleDateString(undefined, { month: 'short', timeZone: 'UTC' });
  const first = days[0]!.day;
  const caption = `${month(first)}${first.slice(0, 4) !== today.slice(0, 4) ? ` ${first.slice(0, 4)}` : ''} – ${month(today)} ${today.slice(0, 4)}`;
  const label = (cell: typeof selection) =>
    `${cell.state === 'logged' ? 'Logged' : cell.state === 'unavailable' ? 'Unavailable' : 'Not logged'} on ${dateLabel(cell.day)}`;
  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{ gap: compact ? 1 : 5 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 8 }}>
        <HabitGlyph icon={habit.icon ?? 'check'} color={colors.accent} />
        <Text
          accessibilityRole="header"
          accessibilityLabel={habit.name}
          numberOfLines={2}
          style={{ flexShrink: 1, color: colors.muted, fontFamily: FONTS.semibold, fontSize: 12 }}>
          {habit.name.toUpperCase()}
        </Text>
      </View>
      <Text
        selectable
        accessibilityLabel={
          summary
            ? `${summary.total} check-ins since ${dateLabel(summary.start)}`
            : 'Total check-ins unavailable'
        }
        style={{
          fontFamily: FONTS.bold,
          fontSize: compact ? 28 : 38,
          lineHeight: compact ? 32 : 43,
          fontVariant: ['tabular-nums'],
          color: colors.foreground,
        }}>
        {summary?.total.toLocaleString() ?? '—'}
      </Text>
      <Text
        style={{
          fontFamily: FONTS.regular,
          fontSize: compact ? 12 : 13,
          lineHeight: compact ? 16 : 19,
          color: colors.muted,
        }}>
        {summary ? `check-ins since ${dateLabel(summary.start)}` : 'Connect to load full history'}
      </Text>
      <View style={{ minHeight: compact ? 28 : 36, justifyContent: 'center' }}>
        <Text style={{ fontFamily: FONTS.medium, fontSize: 12, color: colors.muted }}>
          {caption}
        </Text>
      </View>
      <ContributionGrid
        width={width}
        weekStartsOn={1}
        scaleWeekdayLabels={false}
        selectedDate={selection.day}
        onSelect={setSelected}
        foreground={colors.foreground}
        muted={colors.muted}
        weeks={weeks.map((week) =>
          week.map((cell) => ({
            date: cell.day,
            label: label(cell),
            disabled: cell.state === 'unavailable',
            color:
              cell.state === 'logged'
                ? colors.accent
                : cell.state === 'unlogged'
                  ? colors.unlogged
                  : colors.unavailable,
          }))
        )}
      />
      <Text
        accessibilityLiveRegion="polite"
        selectable
        style={{ fontFamily: FONTS.medium, fontSize: 12, marginTop: 4, color: colors.foreground }}>
        {label(selection)}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 }}>
        <Text
          style={{
            flex: 1,
            fontFamily: FONTS.regular,
            fontSize: 10,
            lineHeight: 14,
            color: colors.muted,
          }}>
          Last 13 weeks · Tap a day
        </Text>
        {[
          ['Not logged', colors.unlogged],
          ['Logged', colors.accent],
        ].map(([name, color]) => (
          <View key={name} style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
            <View style={{ width: 7, height: 7, borderRadius: 1.5, backgroundColor: color }} />
            <Text style={{ fontFamily: FONTS.regular, fontSize: 10, color: colors.muted }}>
              {name}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}
