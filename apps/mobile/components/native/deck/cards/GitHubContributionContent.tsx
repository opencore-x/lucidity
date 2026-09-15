import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { GitHubContributionDay } from '@lucidity/shared';
import { FONTS } from '@/lib/fonts';
import {
  githubCalendarWindow,
  githubDayLabel,
  githubUpdatedLabel,
} from '@/lib/githubContributions';
import type { useGitHubCard } from '@/hooks/useGitHubCard';
import { useCardColors } from '../useCardColors';
import { useColorScheme } from '@/hooks/useColorScheme';

const HEATMAP_COLORS = {
  dark: {
    NONE: '#303533',
    FIRST_QUARTILE: '#0E4429',
    SECOND_QUARTILE: '#006D32',
    THIRD_QUARTILE: '#26A641',
    FOURTH_QUARTILE: '#39D353',
  },
  light: {
    NONE: '#DDE2DF',
    FIRST_QUARTILE: '#9BE9A8',
    SECOND_QUARTILE: '#40C463',
    THIRD_QUARTILE: '#30A14E',
    FOURTH_QUARTILE: '#216E39',
  },
};

export function GitHubContributionContent({ card }: { card: ReturnType<typeof useGitHubCard> }) {
  const colors = useCardColors();
  const { colorScheme } = useColorScheme();
  const heatmap = HEATMAP_COLORS[colorScheme];
  const [offset, setOffset] = useState(0);
  const [selection, setSelection] = useState<GitHubContributionDay | null>(null);
  const { query, needsConnection, contentWidth: width, message } = card;
  const snapshot = query.data?.snapshot;
  const compact = width < 285;
  if (!snapshot)
    return (
      <View style={[styles.empty, { width }]}>
        <Text style={[styles.emptyTitle, { color: colors.foreground }]}>
          {needsConnection
            ? 'Your work,\none day at a time.'
            : query.isFetching ||
                query.isPending ||
                query.data?.status === 'refreshing' ||
                !query.isAccountLoaded
              ? 'Loading your\nGitHub activity…'
              : 'Your graph is\ntaking a moment.'}
        </Text>
        <Text style={[styles.secondary, { color: colors.muted }]}>
          {message ??
            (needsConnection
              ? 'Connect GitHub to see your contributions here.'
              : query.isError || query.data?.status === 'unavailable'
                ? 'We couldn’t load your activity. Try again when you’re online.'
                : query.data?.status === 'reconnect'
                  ? 'Reconnect GitHub to refresh your activity.'
                  : 'Getting your contribution calendar.')}
        </Text>
      </View>
    );

  const window = githubCalendarWindow(snapshot.weeks, offset);
  const days = window.weeks.flatMap((week) => week.contributionDays);
  const selected = days.find((day) => day.date === selection?.date) ?? days[days.length - 1];
  const step = Math.min(23, (width - 20) / 13);
  const month = (date: string) =>
    new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { month: 'short' });
  const firstDate = days[0].date;
  const lastDate = days[days.length - 1].date;
  const caption = `${month(firstDate)}${firstDate.slice(0, 4) !== lastDate.slice(0, 4) ? ` ${firstDate.slice(0, 4)}` : ''} – ${month(lastDate)} ${lastDate.slice(0, 4)}`;
  const status =
    message ??
    (query.isFetching || query.data?.status === 'refreshing'
      ? 'Updating…'
      : query.data?.status === 'reconnect'
        ? 'Reconnect to update'
        : query.isError || query.data?.status === 'unavailable'
          ? 'Saved activity · update delayed'
          : githubUpdatedLabel(snapshot.fetchedAt, query.now));

  return (
    <View style={{ width, gap: compact ? 1 : 5 }}>
      <Text
        style={[
          styles.total,
          { color: colors.foreground },
          compact && { fontSize: 28, lineHeight: 32 },
        ]}
        accessibilityLabel={`${snapshot.totalContributions} contributions in the last year`}>
        {snapshot.totalContributions.toLocaleString()}
      </Text>
      <Text
        style={[
          styles.secondary,
          { color: colors.muted },
          compact && { fontSize: 12, lineHeight: 16 },
        ]}>
        contributions in the last year
      </Text>
      <View style={styles.rangeRow}>
        <Text style={[styles.range, { color: colors.muted }]}>{caption}</Text>
        <View style={{ flexDirection: 'row' }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Earlier contributions"
            disabled={!window.canGoBack}
            accessibilityState={{ disabled: !window.canGoBack }}
            onPress={() => {
              setOffset(offset + 1);
              setSelection(null);
            }}
            style={[styles.arrow, compact && { height: 28 }, !window.canGoBack && styles.disabled]}>
            <Text style={[styles.arrowText, { color: colors.foreground }]}>‹</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Later contributions"
            disabled={!window.canGoForward}
            accessibilityState={{ disabled: !window.canGoForward }}
            onPress={() => {
              setOffset(Math.max(0, offset - 1));
              setSelection(null);
            }}
            style={[
              styles.arrow,
              compact && { height: 28 },
              !window.canGoForward && styles.disabled,
            ]}>
            <Text style={[styles.arrowText, { color: colors.foreground }]}>›</Text>
          </Pressable>
        </View>
      </View>
      <View style={{ flexDirection: 'row' }}>
        <View
          style={{ width: 20 }}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants">
          {['', 'M', '', 'W', '', 'F', ''].map((label, i) => (
            <Text key={i} style={[styles.weekday, { height: step, color: colors.muted }]}>
              {label}
            </Text>
          ))}
        </View>
        {window.weeks.map((week) => (
          <View key={week.contributionDays[0].date}>
            {Array.from({ length: 7 }, (_, weekday) => {
              const day = week.contributionDays.find(
                (day) => new Date(`${day.date}T12:00:00Z`).getUTCDay() === weekday
              );
              return day ? (
                <Pressable
                  key={day.date}
                  accessibilityRole="button"
                  accessibilityLabel={githubDayLabel(day)}
                  accessibilityState={{ selected: selected?.date === day.date }}
                  onPress={() => setSelection(day)}
                  style={{ width: step, height: step, padding: 2 }}>
                  <View
                    style={{
                      flex: 1,
                      borderRadius: 3,
                      backgroundColor: heatmap[day.contributionLevel],
                      borderWidth: selected?.date === day.date ? 1.5 : 0,
                      borderColor: colors.foreground,
                    }}
                  />
                </Pressable>
              ) : (
                <View key={weekday} style={{ width: step, height: step }} />
              );
            })}
          </View>
        ))}
      </View>
      <Text
        style={[styles.selected, { color: colors.foreground }]}
        accessibilityLiveRegion="polite"
        numberOfLines={1}
        adjustsFontSizeToFit>
        {selected ? githubDayLabel(selected) : 'Tap a day to see contributions'}
      </Text>
      <View style={styles.footer}>
        <Text style={[styles.updated, { color: colors.muted }]} numberOfLines={compact ? 1 : 2}>
          {status}
        </Text>
        <View
          style={styles.legend}
          accessibilityLabel="Contribution levels from none on the left to most on the right">
          {Object.entries(heatmap).map(([key, color]) => (
            <View
              key={key}
              style={{ width: 7, height: 7, borderRadius: 1.5, backgroundColor: color }}
            />
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  total: { fontFamily: FONTS.bold, fontSize: 38, lineHeight: 43 },
  secondary: { fontFamily: FONTS.regular, fontSize: 13, lineHeight: 19 },
  rangeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  range: { fontFamily: FONTS.medium, fontSize: 12 },
  arrow: { width: 44, height: 36, alignItems: 'center', justifyContent: 'center' },
  arrowText: { fontSize: 25 },
  disabled: { opacity: 0.25 },
  weekday: {
    fontFamily: FONTS.regular,
    fontSize: 10,
    textAlignVertical: 'center',
    paddingTop: 3,
  },
  selected: { fontFamily: FONTS.medium, fontSize: 12, marginTop: 4 },
  footer: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'space-between' },
  updated: {
    flex: 1,
    fontFamily: FONTS.regular,
    fontSize: 10,
    lineHeight: 14,
  },
  legend: { flexDirection: 'row', gap: 3 },
  empty: { gap: 16, paddingVertical: 12 },
  emptyTitle: { fontFamily: FONTS.bold, fontSize: 30, lineHeight: 36 },
});
