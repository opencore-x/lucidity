import * as React from 'react';
import { useWindowDimensions } from 'react-native';
import {
  Button,
  DatePicker,
  HStack,
  Image,
  Picker,
  ProgressView,
  Spacer,
  Text,
  TextField,
  VStack,
  useNativeState,
} from '@expo/ui/swift-ui';
import {
  buttonStyle,
  contentShape,
  disabled as disabledModifier,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  pickerStyle,
  shapes,
  tag,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useNativeTextChange } from '@/hooks/useNativeTextChange';
import { useIsLargeScreen, READABLE_CONTENT_WIDTH } from '@/lib/responsive';
import type { AutomationSchedule } from '@lucidity/shared';
import { INTERVAL_HOURS, days, ordinal, type Tone } from './automationShared';

/** The SwiftUI building blocks of the iOS automation screens. Android draws its own in controls.tsx. */

export const MUTED = '#8E8E93';

export function useNativePalette() {
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const { width } = useWindowDimensions();
  const largeScreen = useIsLargeScreen();
  const palette = {
    scheme: dark ? ('dark' as const) : ('light' as const),
    accent: dark ? '#0A84FF' : '#007AFF',
    chevron: dark ? '#5B5B5F' : '#C7C7CC',
    green: dark ? '#30D158' : '#34C759',
    orange: dark ? '#FF9F0A' : '#FF9500',
    red: dark ? '#FF453A' : '#FF3B30',
    muted: MUTED,
    // Centres the grouped list into a readable column on a wide iPad.
    gutter: largeScreen ? Math.max(0, (width - READABLE_CONTENT_WIDTH) / 2) : 0,
  };
  return { ...palette, tone: (tone: Tone) => palette[tone] };
}

type Symbol = React.ComponentProps<typeof Image>['systemName'];

/**
 * A two-line row's natural height is a fraction of a pixel (DM Sans line heights), and a column of
 * them leaves a one-pixel black seam wherever the running total rounds over a pixel. A whole-point
 * minimum a little above the natural height keeps every row on the pixel grid.
 */
const ROW_HEIGHT = 44;

function Glyph({ symbol, color }: { symbol: string; color: string }) {
  return (
    <Image
      systemName={symbol as Symbol}
      size={17}
      color={color}
      modifiers={[frame({ width: 26, height: 26, alignment: 'center' })]}
    />
  );
}

/**
 * A grouped-list row: glyph, title, optional subtitle and trailing value, chevron. `contentShape`
 * makes the whole row tappable rather than only the parts that draw.
 */
export function ListRow({
  symbol,
  symbolColor,
  busy = false,
  wrap = false,
  title,
  subtitle,
  subtitleColor = MUTED,
  trailing,
  trailingColor = MUTED,
  chevron = true,
  onPress,
}: {
  symbol?: string;
  symbolColor?: string;
  busy?: boolean;
  wrap?: boolean;
  title: string;
  subtitle?: string;
  subtitleColor?: string;
  trailing?: string;
  trailingColor?: string;
  chevron?: boolean;
  onPress?: () => void;
}) {
  const palette = useNativePalette();
  const row = (
    <HStack
      spacing={12}
      modifiers={[frame({ minHeight: ROW_HEIGHT }), contentShape(shapes.rectangle())]}>
      {busy ? (
        <ProgressView modifiers={[frame({ width: 26 })]} />
      ) : symbol ? (
        <Glyph symbol={symbol} color={symbolColor ?? palette.accent} />
      ) : null}
      <VStack alignment="leading" spacing={2}>
        <Text modifiers={[wrap ? lineLimit() : lineLimit(1)]}>{title}</Text>
        {subtitle ? (
          <Text modifiers={[font({ size: 13 }), foregroundStyle(subtitleColor), wrap ? lineLimit() : lineLimit(2)]}>
            {subtitle}
          </Text>
        ) : null}
      </VStack>
      <Spacer />
      {trailing ? (
        <Text modifiers={[foregroundStyle(trailingColor), lineLimit(1)]}>{trailing}</Text>
      ) : null}
      {onPress && chevron ? (
        <Image systemName="chevron.right" size={13} color={palette.chevron} />
      ) : null}
    </HStack>
  );
  if (!onPress) return row;
  return (
    <Button onPress={onPress} modifiers={[buttonStyle('plain')]}>
      {row}
    </Button>
  );
}

/** Something to do rather than somewhere to go: a tinted label, no chevron. */
export function ActionRow({
  symbol,
  label,
  color,
  busy = false,
  disabled = false,
  onPress,
}: {
  symbol?: string;
  label: string;
  color?: string;
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const palette = useNativePalette();
  const tint = disabled || busy ? MUTED : (color ?? palette.accent);
  return (
    <Button
      onPress={onPress}
      modifiers={[buttonStyle('plain'), disabledModifier(disabled || busy)]}>
      <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
        {symbol ? <Glyph symbol={symbol} color={tint} /> : null}
        <Text modifiers={[foregroundStyle(tint)]}>{label}</Text>
        <Spacer />
        {busy ? <ProgressView /> : null}
      </HStack>
    </Button>
  );
}

const DAYS_OF_MONTH = Array.from({ length: 28 }, (_, index) => index + 1);
const FREQUENCIES: [AutomationSchedule['frequency'], string][] = [
  ['manual', 'Manual'],
  ['daily', 'Daily'],
  ['weekdays', 'Weekdays'],
  ['weekly', 'Weekly'],
  ['monthly', 'Monthly'],
  ['interval', 'Every few hours'],
];

/** Repeat, day, time and interval as native pickers, showing only what the frequency uses. */
export function ScheduleRows({
  value,
  onChange,
  disabled = false,
}: {
  value: AutomationSchedule;
  onChange: (value: AutomationSchedule) => void;
  disabled?: boolean;
}) {
  const [hours, minutes] = value.time.split(':').map(Number);
  const time = new Date();
  time.setHours(hours, minutes, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  const off = disabledModifier(disabled);
  return (
    <>
      <Picker
        label="Repeats"
        selection={value.frequency}
        onSelectionChange={(frequency: AutomationSchedule['frequency']) =>
          onChange({ ...value, frequency })
        }
        modifiers={[pickerStyle('menu'), off]}>
        {FREQUENCIES.map(([id, label]) => (
          <Text key={id} modifiers={[tag(id)]}>
            {label}
          </Text>
        ))}
      </Picker>
      {value.frequency === 'weekly' ? (
        <Picker
          label="Day"
          selection={value.dayOfWeek}
          onSelectionChange={(dayOfWeek: number) => onChange({ ...value, dayOfWeek })}
          modifiers={[pickerStyle('menu'), off]}>
          {days.map((day, index) => (
            <Text key={day} modifiers={[tag(index)]}>
              {day}
            </Text>
          ))}
        </Picker>
      ) : null}
      {value.frequency === 'monthly' ? (
        <Picker
          label="Day"
          selection={value.dayOfMonth ?? 1}
          onSelectionChange={(dayOfMonth: number) => onChange({ ...value, dayOfMonth })}
          modifiers={[pickerStyle('menu'), off]}>
          {DAYS_OF_MONTH.map((day) => (
            <Text key={day} modifiers={[tag(day)]}>
              {ordinal(day)}
            </Text>
          ))}
        </Picker>
      ) : null}
      {value.frequency === 'interval' ? (
        <Picker
          label="Every"
          selection={value.everyHours}
          onSelectionChange={(everyHours: number) => onChange({ ...value, everyHours })}
          modifiers={[pickerStyle('menu'), off]}>
          {INTERVAL_HOURS.map((hoursBetween) => (
            <Text key={hoursBetween} modifiers={[tag(hoursBetween)]}>
              {hoursBetween === 1 ? '1 hour' : `${hoursBetween} hours`}
            </Text>
          ))}
        </Picker>
      ) : value.frequency !== 'manual' ? (
        <DatePicker
          title="Time"
          selection={time}
          displayedComponents={['hourAndMinute']}
          onDateChange={(date) =>
            onChange({ ...value, time: `${pad(date.getHours())}:${pad(date.getMinutes())}` })
          }
          modifiers={[off]}
        />
      ) : null}
    </>
  );
}

/**
 * A native text field that reports every edit. SwiftUI can coalesce rapid keystrokes, so the
 * bound value is observed rather than trusting `onTextChange` (see `useNativeTextChange`).
 * Give it a new `key` to reset it.
 */
export function FormField({
  initial,
  onChangeText,
  placeholder,
  multiline = false,
  modifiers = [],
}: {
  initial: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  multiline?: boolean;
  modifiers?: React.ComponentProps<typeof TextField>['modifiers'];
}) {
  const text = useNativeState(initial);
  useNativeTextChange(text, onChangeText);
  return (
    <TextField
      text={text}
      placeholder={placeholder}
      axis={multiline ? 'vertical' : 'horizontal'}
      modifiers={[
        ...(multiline ? [frame({ minHeight: 88, alignment: 'topLeading' })] : []),
        ...(modifiers ?? []),
      ]}
    />
  );
}
