import * as React from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Host, List, Section, Text as UIText } from '@expo/ui/swift-ui';
import { listStyle, listSectionMargins, foregroundStyle, font } from '@/lib/ui/modifiers';
import { LARGE_TITLE_CONTENT_GAP } from '@/lib/headerConfig';
import { useCollapsingTitle } from '@/lib/collapsingTitle';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useJournalDay, useDeleteSegment } from '@/hooks/useJournal';
import { useCorrectPrompt } from '@/components/native/journal/useCorrectPrompt';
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
  // Native large title + collapse (the Host is the screen root, so react-native-screens can
  // see the SwiftUI scroll view); the hook only supplies the small inline title, which iOS
  // does not draw itself in this arrangement.
  const { scrollModifier, headerTitle } = useCollapsingTitle(heading);

  const day = useJournalDay(localDate || null);
  const remove = useDeleteSegment(localDate);

  const onCorrect = useCorrectPrompt(localDate);

  const segments = day.data?.segments ?? [];
  const totalMs = segments.reduce((sum, s) => sum + (s.durationMs ?? 0), 0);

  return (
    <>
      <Stack.Screen options={{ title: heading, headerTitle }} />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
          <List
            modifiers={[
              ...(scrollModifier ? [scrollModifier] : []),
              listStyle('insetGrouped'),
            ]}>
            <Section
              modifiers={[listSectionMargins({ length: LARGE_TITLE_CONTENT_GAP, edges: 'top' })]}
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
                  onCorrect={onCorrect}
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
    </>
  );
}
