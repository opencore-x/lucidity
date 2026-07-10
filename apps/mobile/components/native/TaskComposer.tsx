import * as React from 'react';
import { HStack, Button, Image, TextField, useNativeState } from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  glassEffect,
  buttonStyle,
  textFieldStyle,
  background,
  shapes,
} from '@expo/ui/swift-ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';

const MUTED_GRAY = '#8E8E93';
const ICON_BLUE = '#0A84FF';
// Opaque card drawn behind the glass for the inline composers, which float over a
// transparent list host (the in-sheet composer sits on the opaque sheet, so it opts out).
const COMPOSER_SURFACE = { light: '#FFFFFF', dark: '#1C1C1E' } as const;
/** The row's single-line height — see the same constant in LucidComposer. An SF Symbol's view
 *  box is taller than a line of text, so without a shared box `alignment="bottom"` strands the
 *  text low on line one. */
const CONTROL_BOX = 30;

/**
 * Shared floating glass composer (✕ / multiline TextField / ▲). Pinned at the bottom
 * of its host so SwiftUI's keyboard avoidance floats it just above the keyboard —
 * the same pattern used for "Add Subtask"/"Add Comment" in the task sheet, reused on
 * the project / Today / Inbox lists for inline task entry.
 *
 * Must be rendered inside a `Host` (or a SwiftUI sheet) as the trailing child of a
 * VStack so it hugs the bottom. Multiline: Enter inserts a newline; submit is ONLY
 * the ▲ button. After sending — or on blur (abandon) — it calls `onClose`, which
 * dismisses the bar and the keyboard.
 */
export function TaskComposer({
  placeholder,
  onSubmit,
  onClose,
  surface = false,
}: {
  placeholder: string;
  onSubmit: (text: string) => void;
  onClose: () => void;
  surface?: boolean;
}) {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const textState = useNativeState('');
  const valueRef = React.useRef('');

  const submit = () => {
    const v = valueRef.current.trim();
    if (v) onSubmit(v);
    onClose();
  };

  return (
    <HStack
      spacing={8}
      // Same reasoning as LucidComposer: the field is `axis="vertical"` and grows with the
      // title, so centred buttons drift to the middle of a wrapped one. Both ✕ and ▲ belong
      // beside the line you're typing on.
      alignment="bottom"
      modifiers={[
        frame({ maxWidth: Infinity }),
        padding({ horizontal: 16, vertical: 12 }),
        // Inline composers float over a transparent list host, so the glass has nothing
        // opaque behind it and reads as "no background". An explicit surface gives it a
        // visible card; in the task sheet the opaque sheet already does this (surface off).
        ...(surface
          ? [background(COMPOSER_SURFACE[scheme], shapes.roundedRectangle({ cornerRadius: 22 }))]
          : []),
        // Rounded rectangle (not capsule) so multi-line text doesn't bleed past the
        // rounded ends; cornerRadius keeps it soft for a single line too. interactive:
        // the glass springs/shimmers and tracks touch (press-hold-swipe) like a live material.
        glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'roundedRectangle', cornerRadius: 22 }),
        padding({ leading: 8, trailing: 8, bottom: 6 }),
      ]}>
      <Button onPress={onClose} modifiers={[buttonStyle('plain')]}>
        <Image systemName="xmark.circle.fill" size={26} color={MUTED_GRAY} modifiers={[frame({ height: CONTROL_BOX })]} />
      </Button>
      <TextField
        text={textState}
        autoFocus
        placeholder={placeholder}
        axis="vertical"
        onTextChange={(t) => {
          valueRef.current = t;
        }}
        onFocusChange={(focused) => {
          if (!focused) onClose();
        }}
        modifiers={[textFieldStyle('plain'), frame({ maxWidth: Infinity, minHeight: CONTROL_BOX })]}
      />
      <Button onPress={submit} modifiers={[buttonStyle('plain')]}>
        <Image systemName="arrow.up.circle.fill" size={28} color={ICON_BLUE} modifiers={[frame({ height: CONTROL_BOX })]} />
      </Button>
    </HStack>
  );
}
