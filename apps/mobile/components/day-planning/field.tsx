import * as React from 'react';
import { Host, TextField, useNativeState } from '@expo/ui/swift-ui';
import { accessibilityLabel, disabled, font, foregroundStyle, frame, lineLimit } from '@/lib/ui/modifiers';
import { useNativeTextChange } from '@/hooks/useNativeTextChange';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useCardColors } from '@/components/native/deck/useCardColors';

export interface PlanningFieldHandle { read: () => string }
export interface PlanningFieldProps {
  value: string; onChange: (value: string) => void; label: string;
  multiline?: boolean; editable?: boolean; ref?: React.Ref<PlanningFieldHandle>;
}
export function PlanningField({ value, onChange, label, multiline = false, editable = true, ref }: PlanningFieldProps) {
  const state = useNativeState(value);
  const colors = useCardColors();
  const { colorScheme } = useColorScheme();
  useNativeTextChange(state, onChange);
  React.useEffect(() => { if (state.get() !== value) state.set(value); }, [state, value]);
  React.useImperativeHandle(ref, () => ({ read: () => state.get() }), [state]);
  return <Host matchContents={{ vertical: true }} colorScheme={colorScheme} style={{ width: '100%' }}>
    <TextField text={state} placeholder={label} axis={multiline ? 'vertical' : 'horizontal'} maxLength={multiline ? 4000 : 500}
      modifiers={[accessibilityLabel(label), font({ size: multiline ? 20 : 17 }), foregroundStyle(colors.foreground),
        frame({ minHeight: multiline ? 140 : 44, maxWidth: Infinity, alignment: 'topLeading' }),
        multiline ? lineLimit({ min: 5, max: 12 }) : lineLimit(2), disabled(!editable)]} />
  </Host>;
}
