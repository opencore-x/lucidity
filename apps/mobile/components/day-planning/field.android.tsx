import * as React from 'react';
import { Host, TextInput } from '@expo/ui';
import { useNativeState } from '@expo/ui/jetpack-compose';
import { useNativeTextChange } from '@/hooks/useNativeTextChange';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useCardColors } from '@/components/native/deck/useCardColors';
import { FONTS } from '@/lib/fonts';
import type { PlanningFieldProps } from './field';
export type { PlanningFieldHandle, PlanningFieldProps } from './field';

export function PlanningField({ value, onChange, label, multiline = false, editable = true, autoFocus = false, ref }: PlanningFieldProps) {
  const state = useNativeState(value);
  const colors = useCardColors();
  const { colorScheme } = useColorScheme();
  useNativeTextChange(state, onChange);
  React.useImperativeHandle(ref, () => ({ read: () => state.get(), write: (text) => state.set(text) }), [state]);
  return <Host matchContents={{ vertical: true }} ignoreSafeArea="all" colorScheme={colorScheme} seedColor={colors.foreground} style={{ width: '100%' }}>
    <TextInput autoFocus={autoFocus} value={state} placeholder={label} editable={editable} multiline={multiline}
      numberOfLines={multiline ? 5 : 1} maxLength={multiline ? 4000 : 500}
      textStyle={{ fontFamily: FONTS.regular, fontSize: multiline ? 20 : 17, color: colors.foreground }} />
  </Host>;
}
