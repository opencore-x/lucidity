import * as React from 'react';
import {
  ScrollView,
  View,
  Text,
  TextInput,
  Pressable,
  type TextInputProps,
  RefreshControl,
} from 'react-native';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useAutomationStore } from '@/stores/automationStore';
import { SURFACES } from '@/lib/androidTheme';
import type { AutomationSchedule } from '@lucidity/shared';
import { days, useAutomationRefresh } from './automationShared';

export {
  days,
  editRoute,
  jobRoute,
  runRoute,
  scheduleLabel,
  useAutomationRefresh,
} from './automationShared';

/** Shared React Native styling for Android automations and webhook setup. */
export function useAutomationColors() {
  const { colorScheme } = useColorScheme();
  const s = SURFACES[colorScheme === 'dark' ? 'dark' : 'light'];
  return {
    bg: s.background,
    surface: s.card,
    text: s.foreground,
    muted: s.muted,
    accent: s.accent,
    border: s.outline,
    error: colorScheme === 'dark' ? '#FFB4A9' : '#B3261E',
  };
}
export function Copy({
  children,
  muted,
  title,
}: {
  children: React.ReactNode;
  muted?: boolean;
  title?: boolean;
}) {
  const colors = useAutomationColors();
  return (
    <Text
      selectable
      style={{
        color: muted ? colors.muted : colors.text,
        fontSize: title ? 21 : 15,
        lineHeight: title ? 28 : 22,
        fontWeight: title ? '600' : '400',
      }}>
      {children}
    </Text>
  );
}
export function Panel({ children }: { children: React.ReactNode }) {
  const colors = useAutomationColors();
  return (
    <View
      style={{
        padding: 18,
        gap: 12,
        borderRadius: 20,
        borderCurve: 'continuous',
        backgroundColor: colors.surface,
      }}>
      {children}
    </View>
  );
}
export function Action({
  label,
  onPress,
  disabled,
  secondary,
  selected,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
  selected?: boolean;
}) {
  const colors = useAutomationColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        paddingHorizontal: 16,
        paddingVertical: 12,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: selected ? colors.accent : colors.border,
        backgroundColor: secondary ? 'transparent' : colors.accent,
        opacity: disabled ? 0.45 : pressed ? 0.65 : 1,
        justifyContent: 'center',
      })}>
      <Text style={{ color: secondary ? colors.text : colors.bg, fontWeight: '600', fontSize: 15 }}>
        {label}
      </Text>
    </Pressable>
  );
}
export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const colors = useAutomationColors();
  return (
    <View style={{ gap: 6 }}>
      <Copy muted>{label}</Copy>
      <TextInput
        {...props}
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        style={{
          minHeight: 48,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: colors.border,
          color: colors.text,
          padding: 12,
          fontSize: 16,
          ...(props.multiline ? { minHeight: 100, textAlignVertical: 'top' } : {}),
        }}
      />
    </View>
  );
}
export const row = { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 8 };
export function ScheduleFields({
  value,
  onChange,
}: {
  value: AutomationSchedule;
  onChange: (value: AutomationSchedule) => void;
}) {
  return (
    <View style={{ gap: 12 }}>
      <View style={row}>
        {(['manual', 'daily', 'weekdays', 'weekly', 'monthly', 'interval'] as const).map((frequency) => (
          <Action
            key={frequency}
            label={
              {
                manual: 'Manual',
                daily: 'Daily',
                weekdays: 'Weekdays',
                weekly: 'Weekly',
                monthly: 'Monthly',
                interval: 'Every few hours',
              }[frequency]
            }
            secondary
            selected={value.frequency === frequency}
            onPress={() => onChange({ ...value, frequency })}
          />
        ))}
      </View>
      {value.frequency === 'weekly' && (
        <View style={row}>
          {days.map((day, dayOfWeek) => (
            <Action
              key={day}
              label={day}
              secondary
              selected={value.dayOfWeek === dayOfWeek}
              onPress={() => onChange({ ...value, dayOfWeek })}
            />
          ))}
        </View>
      )}
      {value.frequency === 'monthly' && (
        <Field
          label="Day of the month · 1 to 28"
          value={String(value.dayOfMonth ?? 1)}
          keyboardType="number-pad"
          onChangeText={(text) => onChange({ ...value, dayOfMonth: Number(text) })}
        />
      )}
      {value.frequency !== 'manual' &&
        (value.frequency === 'interval' ? (
          <Field
            label="Hours between runs · 1, 2, 3, 4, 6, 8 or 12"
            value={String(value.everyHours)}
            keyboardType="number-pad"
            onChangeText={(text) => onChange({ ...value, everyHours: Number(text) })}
          />
        ) : (
          <Field
            label="Time · 24-hour clock"
            placeholder="10:00"
            value={value.time}
            onChangeText={(time) => onChange({ ...value, time })}
          />
        ))}
      <Field
        label="Timezone"
        autoCapitalize="none"
        autoCorrect={false}
        value={value.timezone}
        onChangeText={(timezone) => onChange({ ...value, timezone })}
      />
    </View>
  );
}
export function Page({
  title,
  children,
  runId,
  refreshExtra,
}: {
  title: string;
  children: React.ReactNode;
  runId?: string;
  refreshExtra?: () => Promise<unknown>;
}) {
  const colors = useAutomationColors();
  const state = useAutomationStore();
  const availability = useAutomationRefresh(runId);
  return (
    <AutomationPage title={title} refreshing={state.loading} onRefresh={() => {
      void Promise.allSettled([state.refresh(runId ? { runId } : {}), refreshExtra?.()]);
    }}>
      {!availability.canSend && (
        <Panel>
          <Copy title>{availability.title}</Copy>
          <Copy muted>{availability.detail}</Copy>
          {state.updatedAt && (
            <Copy muted>Saved results · {new Date(state.updatedAt).toLocaleString()}</Copy>
          )}
        </Panel>
      )}
      {state.error && (
        <Text selectable accessibilityRole="alert" style={{ color: colors.error, fontSize: 15 }}>
          {state.error}
        </Text>
      )}
      {children}
    </AutomationPage>
  );
}

export function AutomationPage({ title, children, refreshing, onRefresh }: {
  title: string;
  children: React.ReactNode;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const colors = useAutomationColors();
  const insets = useSafeAreaInsets();
  return (
    <>
      <Stack.Screen
        options={{
          title,
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: colors.bg },
        }}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        style={{ backgroundColor: colors.bg, flex: 1 }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.accent}
          />
        }
        contentContainerStyle={{
          padding: 20,
          paddingBottom: insets.bottom + 36,
          gap: 18,
          width: '100%',
          maxWidth: 700,
          alignSelf: 'center',
        }}>
        {children}
      </ScrollView>
    </>
  );
}
