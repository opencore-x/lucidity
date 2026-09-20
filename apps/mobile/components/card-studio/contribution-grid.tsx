import { Pressable, Text, View } from 'react-native';
import { FONTS } from '@/lib/fonts';

export interface ContributionCell {
  date: string;
  color: string;
  label: string;
  disabled?: boolean;
}

/** The GitHub card's roomy 13-week grid, shared without changing its geometry. */
export function ContributionGrid({
  weeks,
  width,
  selectedDate,
  onSelect,
  foreground,
  muted,
  weekStartsOn = 0,
  scaleWeekdayLabels = true,
}: {
  weeks: readonly (readonly ContributionCell[])[];
  width: number;
  selectedDate?: string;
  onSelect: (date: string) => void;
  foreground: string;
  muted: string;
  weekStartsOn?: 0 | 1;
  scaleWeekdayLabels?: boolean;
}) {
  const step = Math.min(23, Math.max(1, (width - 20) / 13));
  const rows = Array.from({ length: 7 }, (_, i) => (i + weekStartsOn) % 7);
  return (
    <View style={{ flexDirection: 'row' }}>
      <View
        style={{ width: 20 }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants">
        {rows.map((weekday) => (
          <Text
            key={weekday}
            allowFontScaling={scaleWeekdayLabels}
            style={{
              fontFamily: FONTS.regular,
              fontSize: 10,
              textAlignVertical: 'center',
              paddingTop: 3,
              height: step,
              color: muted,
            }}>
            {({ 1: 'M', 3: 'W', 5: 'F' } as Record<number, string>)[weekday] ?? ''}
          </Text>
        ))}
      </View>
      {weeks.map((week) => (
        <View key={week[0]?.date}>
          {rows.map((weekday) => {
            const day = week.find(
              (cell) => new Date(`${cell.date}T12:00:00Z`).getUTCDay() === weekday
            );
            return day ? (
              <Pressable
                key={day.date}
                accessibilityRole="button"
                accessibilityLabel={day.label}
                accessibilityState={{
                  selected: selectedDate === day.date,
                  disabled: !!day.disabled,
                }}
                disabled={day.disabled}
                onPress={() => onSelect(day.date)}
                style={{ width: step, height: step, padding: 2 }}>
                <View
                  style={{
                    flex: 1,
                    borderRadius: 3,
                    backgroundColor: day.color,
                    borderWidth: selectedDate === day.date ? 1.5 : 0,
                    borderColor: foreground,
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
  );
}
