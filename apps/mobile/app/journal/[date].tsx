import * as React from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Host, List, Section, Text as UIText } from '@expo/ui/swift-ui';
import { listStyle, foregroundStyle, font } from '@/lib/ui/modifiers';
import { useCollapsingTitle, LargeTitleRow } from '@/lib/collapsingTitle';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import { useJournalDay, useDeleteSegment } from '@/hooks/useJournal';
import { SegmentRow } from '@/components/native/journal/SegmentRow';
import { dayLabel, daySubtitle } from '@/lib/journalDates';

const RED = '#FF453A';

/**
 * One past day, read back in full.
 *
 * Deliberately has no capture control: you cannot add to Tuesday on Thursday, because the
 * timestamps would be a lie and every downstream inference reads them as fact. Capture is
 * always "now", on the index screen.
 */
export default function JournalDayScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const { date } = useLocalSearchParams<{ date: string }>();
  const localDate = typeof date === 'string' ? date : '';

  const heading = localDate ? dayLabel(localDate) : 'Journal';
  // Same reason as the index screen: a SwiftUI List's scroll view is invisible to
  // react-native-screens, so the large title is drawn as a row instead.
  const { scrollModifier, headerTitle } = useCollapsingTitle(heading);

  const day = useJournalDay(localDate || null);
  const remove = useDeleteSegment(localDate);

  const segments = day.data?.segments ?? [];
  const totalMs = segments.reduce((sum, s) => sum + (s.durationMs ?? 0), 0);

  return (
    <>
      <Stack.Screen options={{ title: heading, headerLargeTitle: false, headerTitle }} />
      <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
        <Host style={{ flex: 1 }} colorScheme={scheme}>
          <List
            modifiers={[
              ...(scrollModifier ? [scrollModifier] : []),
              listStyle('insetGrouped'),
            ]}>
            <LargeTitleRow title={heading} />
            <Section
              footer={
                segments.length > 0 ? (
                  <UIText>{daySubtitle(segments.length, totalMs)}</UIText>
                ) : undefined
              }>
              {segments.map((segment) => (
                <SegmentRow
                  key={segment.id}
                  segment={segment}
                  scheme={scheme}
                  onDelete={(s) => remove.mutate(s.id)}
                />
              ))}
            </Section>

            {day.isError ? (
              <Section>
                {/* An error is not an empty day — saying "nothing here" when the fetch failed
                    is how you send someone hunting for a bug that doesn't exist. */}
                <UIText modifiers={[foregroundStyle(RED), font({ size: 14 })]}>
                  {"Couldn't load this day."}
                </UIText>
              </Section>
            ) : !day.isLoading && segments.length === 0 ? (
              <Section>
                <UIText>{'Nothing was journalled on this day.'}</UIText>
              </Section>
            ) : null}
          </List>
        </Host>

        {day.isLoading ? (
          <View style={[StyleSheet.absoluteFill, { justifyContent: 'center' }]} pointerEvents="none">
            <ActivityIndicator />
          </View>
        ) : null}
      </View>
    </>
  );
}
