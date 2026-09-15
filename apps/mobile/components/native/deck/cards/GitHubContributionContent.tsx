import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { GitHubContributionDay } from '@lucidity/shared';
import { FONTS } from '@/lib/fonts';
import {
  githubCalendarWindow,
  githubDayLabel,
  githubUpdatedLabel,
} from '@/lib/githubContributions';
import type { useGitHubCard } from '@/hooks/useGitHubCard';
import { CARD_FG, CARD_FG_MUTED } from '../cardTokens';

const COLORS = {
  NONE: '#303533',
  FIRST_QUARTILE: '#0E4429',
  SECOND_QUARTILE: '#006D32',
  THIRD_QUARTILE: '#26A641',
  FOURTH_QUARTILE: '#39D353',
};

export function GitHubContributionContent({ card }: { card: ReturnType<typeof useGitHubCard> }) {
  const [offset, setOffset] = useState(0);
  const [selection, setSelection] = useState<GitHubContributionDay | null>(null);
  const { query, needsConnection, contentWidth: width, message } = card;
  const snapshot = query.data?.snapshot;
  const compact = width < 285;
  if (!snapshot)
    return (
      <View style={[styles.empty, { width }]}>
        <Text style={styles.emptyTitle}>
          {needsConnection
            ? 'Your work,\none day at a time.'
            : query.isFetching || query.isPending || !query.isAccountLoaded
              ? 'Loading your\nGitHub activity…'
              : 'Your graph is\ntaking a moment.'}
        </Text>
        <Text style={styles.secondary}>
          {message ??
            (needsConnection
              ? 'Connect GitHub to see your contributions here.'
              : query.isError || query.data?.status === 'unavailable'
                ? 'We couldn’t load your activity. Try again when you’re online.'
                : query.data?.status === 'reconnect'
                  ? 'Reconnect GitHub to refresh your activity.'
                  : 'Getting your contribution calendar.')}
        </Text>
        {query.isFetching ? (
          <ActivityIndicator color={CARD_FG_MUTED} style={{ alignSelf: 'flex-start' }} />
        ) : null}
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
    <View style={{ width, gap: compact ? 2 : 5 }}>
      <Text
        style={[styles.total, compact && { fontSize: 30, lineHeight: 35 }]}
        accessibilityLabel={`${snapshot.totalContributions} contributions in the last year`}>
        {snapshot.totalContributions.toLocaleString()}
      </Text>
      <Text style={[styles.secondary, compact && { fontSize: 12, lineHeight: 16 }]}>
        contributions in the last year
      </Text>
      <View style={styles.rangeRow}>
        <Text style={styles.range}>{caption}</Text>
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
            <Text style={styles.arrowText}>‹</Text>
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
            <Text style={styles.arrowText}>›</Text>
          </Pressable>
        </View>
      </View>
      <View style={{ flexDirection: 'row' }}>
        <View
          style={{ width: 20 }}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants">
          {['', 'M', '', 'W', '', 'F', ''].map((label, i) => (
            <Text key={i} style={[styles.weekday, { height: step }]}>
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
                      backgroundColor: COLORS[day.contributionLevel],
                      borderWidth: selected?.date === day.date ? 1.5 : 0,
                      borderColor: CARD_FG,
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
        style={styles.selected}
        accessibilityLiveRegion="polite"
        numberOfLines={1}
        adjustsFontSizeToFit>
        {selected ? githubDayLabel(selected) : 'Tap a day to see contributions'}
      </Text>
      <View style={styles.footer}>
        <Text style={styles.updated} numberOfLines={2}>
          {status}
        </Text>
        <View
          style={styles.legend}
          accessibilityLabel="Darker green means fewer contributions; brighter green means more">
          {Object.entries(COLORS).map(([key, color]) => (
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
  total: { fontFamily: FONTS.bold, fontSize: 38, lineHeight: 43, color: CARD_FG },
  secondary: { fontFamily: FONTS.regular, fontSize: 13, lineHeight: 19, color: CARD_FG_MUTED },
  rangeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  range: { fontFamily: FONTS.medium, fontSize: 12, color: CARD_FG_MUTED },
  arrow: { width: 44, height: 36, alignItems: 'center', justifyContent: 'center' },
  arrowText: { fontSize: 25, color: CARD_FG },
  disabled: { opacity: 0.25 },
  weekday: {
    fontFamily: FONTS.regular,
    fontSize: 10,
    color: CARD_FG_MUTED,
    textAlignVertical: 'center',
    paddingTop: 3,
  },
  selected: { fontFamily: FONTS.medium, fontSize: 12, color: CARD_FG, marginTop: 4 },
  footer: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'space-between' },
  updated: {
    flex: 1,
    fontFamily: FONTS.regular,
    fontSize: 10,
    lineHeight: 14,
    color: CARD_FG_MUTED,
  },
  legend: { flexDirection: 'row', gap: 3 },
  empty: { gap: 16, paddingVertical: 12 },
  emptyTitle: { fontFamily: FONTS.bold, fontSize: 30, lineHeight: 36, color: CARD_FG },
});
