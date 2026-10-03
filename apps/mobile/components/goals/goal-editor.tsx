import * as React from 'react';
import { View, TextInput, Switch, Keyboard } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { type GoalInput, type GoalCadence } from '@lucidity/shared';
import { useCardColors } from '@/components/native/deck/useCardColors';
import { StudioButton, StudioText } from '@/components/card-studio/controls';
import { FONTS } from '@/lib/fonts';
import { monthTimeframe, goalTimeLabel } from '@/lib/goals';

export function GoalEditor({
  draft,
  onChange,
  disabled,
  compact,
}: {
  draft: GoalInput;
  onChange: (input: GoalInput) => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const colors = useCardColors();
  const inputStyle = {
    minHeight: 48,
    padding: 12,
    borderRadius: 12,
    backgroundColor: colors.raised,
    color: colors.foreground,
    fontFamily: FONTS.medium,
    fontSize: 16,
  };
  const shiftMonth = (offset: number) => {
    const parsed = new Date(draft.timeframe.end + 'T12:00:00Z');
    const date = Number.isFinite(parsed.getTime()) ? parsed : new Date();
    const precision = draft.timeframe.precision;
    const months = precision === 'year' ? 12 : precision === 'quarter' ? 3 : 1;
    const endMonth = date.getUTCMonth() + offset * months;
    const end = monthTimeframe(date.getUTCFullYear(), endMonth, draft.timeframe.timeZone);
    onChange({
      ...draft,
      timeframe: {
        ...end,
        start: monthTimeframe(
          date.getUTCFullYear(),
          endMonth - months + 1,
          draft.timeframe.timeZone
        ).start,
        precision: precision === 'custom' ? 'month' : precision,
      },
    });
  };
  return (
    <View style={{ gap: 12 }}>
      <StudioText maxFontSizeMultiplier={compact ? 1.6 : undefined} size={12} muted bold>
        WHAT I WANT
      </StudioText>
      <TextInput
        maxFontSizeMultiplier={compact ? 1.6 : undefined}
        testID="goal-title"
        accessibilityLabel="Goal title"
        value={draft.title}
        onChangeText={(title) => onChange({ ...draft, title })}
        placeholder="Launch Lucidity in October"
        placeholderTextColor={colors.faint}
        editable={!disabled}
        multiline
        submitBehavior="blurAndSubmit"
        returnKeyType="done"
        onSubmitEditing={Keyboard.dismiss}
        maxLength={240}
        style={[inputStyle, { fontSize: 22 }]}
      />
      <StudioText maxFontSizeMultiplier={compact ? 1.6 : undefined} size={12} muted bold>
        TIMEFRAME
      </StudioText>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <StudioButton
          maxFontSizeMultiplier={compact ? 1.6 : undefined}
          secondary
          accessibilityLabel="Previous period"
          disabled={disabled}
          onPress={() => shiftMonth(-1)}
          style={{ width: 44, paddingHorizontal: 0 }}>
          <ChevronLeft size={18} color={colors.foreground} />
        </StudioButton>
        <StudioText
          maxFontSizeMultiplier={compact ? 1.6 : undefined}
          bold
          style={{ flex: 1, textAlign: 'center' }}>
          {goalTimeLabel(draft.timeframe)}
        </StudioText>
        <StudioButton
          maxFontSizeMultiplier={compact ? 1.6 : undefined}
          secondary
          accessibilityLabel="Next period"
          disabled={disabled}
          onPress={() => shiftMonth(1)}
          style={{ width: 44, paddingHorizontal: 0 }}>
          <ChevronRight size={18} color={colors.foreground} />
        </StudioButton>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
        {(['month', 'quarter', 'year', 'custom'] as const).map((precision) => (
          <StudioButton
            maxFontSizeMultiplier={compact ? 1.6 : undefined}
            key={precision}
            label={precision[0].toUpperCase() + precision.slice(1)}
            secondary={draft.timeframe.precision !== precision}
            disabled={disabled}
            style={{ paddingHorizontal: 10, minHeight: 40 }}
            onPress={() => {
              const parsed = new Date(draft.timeframe.end + 'T12:00:00Z');
              const date = Number.isFinite(parsed.getTime()) ? parsed : new Date();
              const year = date.getUTCFullYear(),
                month = date.getUTCMonth();
              const startMonth =
                precision === 'year'
                  ? 0
                  : precision === 'quarter'
                    ? Math.floor(month / 3) * 3
                    : month;
              const endMonth =
                precision === 'year' ? 11 : precision === 'quarter' ? startMonth + 2 : month;
              onChange({
                ...draft,
                reviews:
                  precision === 'year' && !draft.reviews.includes('yearly')
                    ? [...draft.reviews, 'yearly']
                    : draft.reviews,
                timeframe:
                  precision === 'custom'
                    ? { ...draft.timeframe, precision }
                    : {
                        start: monthTimeframe(year, startMonth, draft.timeframe.timeZone).start,
                        end: monthTimeframe(year, endMonth, draft.timeframe.timeZone).end,
                        precision,
                        timeZone: draft.timeframe.timeZone,
                      },
              });
            }}
          />
        ))}
      </View>
      {draft.timeframe.precision === 'custom' && (
        <View style={{ gap: 8 }}>
          <TextInput
            maxFontSizeMultiplier={compact ? 1.6 : undefined}
            accessibilityLabel="Goal start date"
            placeholder="Start YYYY-MM-DD"
            value={draft.timeframe.start}
            editable={!disabled}
            style={inputStyle}
            onChangeText={(start) =>
              onChange({ ...draft, timeframe: { ...draft.timeframe, start } })
            }
            autoCapitalize="none"
          />
          <TextInput
            maxFontSizeMultiplier={compact ? 1.6 : undefined}
            accessibilityLabel="Goal end date"
            placeholder="End YYYY-MM-DD"
            value={draft.timeframe.end}
            editable={!disabled}
            style={inputStyle}
            onChangeText={(end) => onChange({ ...draft, timeframe: { ...draft.timeframe, end } })}
            autoCapitalize="none"
          />
        </View>
      )}
      <StudioText maxFontSizeMultiplier={compact ? 1.6 : undefined} muted size={12}>
        {draft.timeframe.start} to {draft.timeframe.end} · {draft.timeframe.timeZone}
      </StudioText>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <StudioText maxFontSizeMultiplier={compact ? 1.6 : undefined} style={{ flex: 1 }}>
          Quiet daily checks
        </StudioText>
        <Switch
          accessibilityLabel="Quiet daily goal tracking"
          disabled={disabled}
          value={draft.tracking}
          onValueChange={(tracking) => onChange({ ...draft, tracking })}
        />
      </View>
      <StudioText maxFontSizeMultiplier={compact ? 1.6 : undefined} size={12} muted bold>
        DISCUSS OVER TIME
      </StudioText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {(['weekly', 'monthly', 'yearly'] as GoalCadence[]).map((cadence) => (
          <StudioButton
            maxFontSizeMultiplier={compact ? 1.6 : undefined}
            key={cadence}
            label={cadence[0].toUpperCase() + cadence.slice(1)}
            selected={draft.reviews.includes(cadence)}
            disabled={disabled}
            secondary={!draft.reviews.includes(cadence)}
            style={{ paddingHorizontal: 12 }}
            onPress={() =>
              onChange({
                ...draft,
                reviews: draft.reviews.includes(cadence)
                  ? draft.reviews.filter((item) => item !== cadence)
                  : [...draft.reviews, cadence],
              })
            }
          />
        ))}
      </View>
    </View>
  );
}
