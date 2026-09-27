import * as React from 'react';
import { Host, TextField, useNativeState, type TextFieldRef } from '@expo/ui/swift-ui';
import { accessibilityLabel, disabled, font, foregroundStyle, frame, lineLimit } from '@/lib/ui/modifiers';
import { useNativeTextChange } from '@/hooks/useNativeTextChange';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useCardColors } from '@/components/native/deck/useCardColors';
import { NATIVE_FONTS } from '@/lib/fonts';

export interface PlanningFieldHandle { read: () => string; write: (text: string) => void; blur: () => void }
export interface PlanningFieldProps {
  value: string; onChange: (value: string) => void; label: string;
  multiline?: boolean; wrap?: boolean; editable?: boolean; autoFocus?: boolean; onFocus?: () => void; ref?: React.Ref<PlanningFieldHandle>;
}
export function PlanningField({ value, onChange, label, multiline = false, wrap = false, editable = true, autoFocus = false, onFocus, ref }: PlanningFieldProps) {
  const state = useNativeState(value);
  const input = React.useRef<TextFieldRef>(null);
  const colors = useCardColors();
  const { colorScheme } = useColorScheme();
  useNativeTextChange(state, onChange);
  // Native owns edits. Mirroring each React echo into the binding can overwrite
  // newer keystrokes; only explicit actions (dictation/reset) write to it.
  React.useImperativeHandle(ref, () => ({ read: () => state.get(), write: (text) => state.set(text), blur: () => { void input.current?.blur(); } }), [state]);
  return <Host matchContents={{ vertical: true }} ignoreSafeArea="all" colorScheme={colorScheme} style={{ width: '100%' }}>
    <TextField ref={input} autoFocus={autoFocus} onFocusChange={(focused) => { if (focused) onFocus?.(); }} text={state} placeholder={label} axis={multiline || wrap ? 'vertical' : 'horizontal'} maxLength={multiline ? 4000 : 500}
      modifiers={[accessibilityLabel(label), font({ family: NATIVE_FONTS.regular, size: multiline ? 23 : 17 }), foregroundStyle(colors.foreground),
        frame({ minHeight: multiline ? 140 : 44, maxWidth: Infinity, alignment: 'topLeading' }),
        multiline ? lineLimit({ min: 5, max: 12 }) : wrap ? lineLimit({ min: 1, max: 8 }) : lineLimit(2), disabled(!editable)]} />
  </Host>;
}
