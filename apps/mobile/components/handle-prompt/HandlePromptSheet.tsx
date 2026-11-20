import * as React from 'react';
import {
  Host,
  BottomSheet,
  ScrollView,
  Group,
  VStack,
  HStack,
  Text,
  TextField,
  Button,
  ProgressView,
  RNHostView,
  useNativeState,
} from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  font,
  foregroundStyle,
  background,
  buttonStyle,
  controlSize,
  disabled,
  shapes,
  textFieldStyle,
  textInputAutocapitalization,
  autocorrectionDisabled,
  submitLabel,
  onSubmit,
  multilineTextAlignment,
  fixedSize,
  presentationDetents,
  presentationDragIndicator,
  interactiveDismissDisabled,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useNativeTextChange } from '@/hooks/useNativeTextChange';
import { ThinkingOrb } from '@/components/native/thinking-orb';
import { useHandleOffer, useHandlePicker } from './useHandlePicker';

/** Near square on a phone, and the same height in every phase so nothing jumps. */
const SHEET_HEIGHT = 450;
const FIELD_BG = { light: '#EFEFF4', dark: '#2C2C2E' } as const;
const TONE = {
  muted: { light: '#6E6E73', dark: '#98989F' },
  bad: { light: '#C62828', dark: '#FF453A' },
  good: { light: '#1E8E3E', dark: '#30D158' },
} as const;

/**
 * The optional "pick a handle" sheet. It offers itself now and then (see
 * `shouldOfferHandle`) and opens from any "Pick a handle" button. Saving swaps the form
 * for the orb, then a one-line confirmation, then it closes itself.
 */
export function HandlePromptSheet() {
  useHandleOffer();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const picker = useHandlePicker();
  const { phase, suggestion, onChangeText } = picker;

  const text = useNativeState('');
  useNativeTextChange(text, onChangeText);
  // The field owns its text natively, so a suggestion that arrives after the sheet is
  // up has to be written into it rather than passed as a prop.
  React.useEffect(() => {
    if (suggestion) text.set(suggestion);
  }, [suggestion, text]);

  const muted = TONE.muted[scheme];
  const onDismiss = React.useCallback(() => {
    picker.reset();
    text.set('');
  }, [picker, text]);

  return (
    <Host style={{ position: 'absolute' }} pointerEvents="none" colorScheme={scheme}>
      <BottomSheet
        isPresented={picker.isPresented}
        onIsPresentedChange={(open) => {
          if (!open) picker.dismiss();
        }}
        onDismiss={onDismiss}>
        <Group
          modifiers={[
            presentationDetents([{ height: SHEET_HEIGHT }, 'large']),
            presentationDragIndicator(phase === 'pick' ? 'visible' : 'hidden'),
            interactiveDismissDisabled(phase === 'saving'),
          ]}>
          {phase === 'pick' ? (
            <ScrollView>
            <VStack
              spacing={0}
              alignment="leading"
              modifiers={[
                frame({ maxWidth: Infinity, alignment: 'top' }),
                padding({ horizontal: 24, top: 36, bottom: 16 }),
              ]}>
              <HStack spacing={14} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' }), padding({ all: 16 }), background(FIELD_BG[scheme], shapes.roundedRectangle({ cornerRadius: 16 })), padding({ bottom: 22 })]}>
                <Text modifiers={[font({ size: 24 }), foregroundStyle(muted)]}>@</Text>
                <VStack alignment="leading" spacing={3}>
                  <Text modifiers={[font({ size: 15, weight: 'semibold' })]}>{picker.name ?? 'Your profile'}</Text>
                  <Text modifiers={[font({ size: 13 }), foregroundStyle(muted)]}>{picker.canonical ? `@${picker.canonical}` : 'Your place in Lucidity'}</Text>
                </VStack>
              </HStack>
              <Text modifiers={[font({ size: 24, weight: 'bold' })]}>Choose your @handle</Text>
              <Text
                modifiers={[
                  font({ size: 15 }),
                  foregroundStyle(muted),
                  fixedSize({ horizontal: false, vertical: true }),
                  padding({ top: 6, bottom: 20 }),
                ]}>
                A familiar name for the people you work with.
              </Text>

              <HStack
                spacing={4}
                modifiers={[
                  frame({ maxWidth: Infinity }),
                  padding({ horizontal: 14, vertical: 13 }),
                  background(FIELD_BG[scheme], shapes.roundedRectangle({ cornerRadius: 12 })),
                ]}>
                <Text modifiers={[font({ size: 17 }), foregroundStyle(muted)]}>@</Text>
                <TextField
                  text={text}
                  placeholder="handle"
                  modifiers={[
                    textFieldStyle('plain'),
                    textInputAutocapitalization('never'),
                    autocorrectionDisabled(true),
                    submitLabel('done'),
                    onSubmit(() => void picker.save()),
                    frame({ maxWidth: Infinity, minHeight: 22 }),
                  ]}
                />
                {picker.checking ? <ProgressView /> : null}
              </HStack>

              {/* Always one line tall, so the buttons below never shift as a verdict arrives. */}
              <Text
                modifiers={[
                  font({ size: 13 }),
                  foregroundStyle(picker.hint ? TONE[picker.hint.tone][scheme] : muted),
                  frame({ maxWidth: Infinity, minHeight: 18, alignment: 'leading' }),
                  padding({ top: 8, bottom: 18 }),
                ]}>
                {picker.hint?.text ?? ' '}
              </Text>

              {picker.availabilityError && <Button label="Check again" onPress={picker.retryAvailability} modifiers={[buttonStyle('borderless')]} />}
              <Button
                onPress={() => void picker.save()}
                modifiers={[
                  frame({ maxWidth: Infinity }),
                  buttonStyle('glassProminent'),
                  controlSize('large'),
                  disabled(!picker.canSave),
                ]}>
                <Text modifiers={[frame({ maxWidth: Infinity }), font({ weight: 'semibold' })]}>
                  Use this handle
                </Text>
              </Button>
              <Button
                onPress={picker.dismiss}
                modifiers={[buttonStyle('borderless'), frame({ maxWidth: Infinity }), padding({ top: 10 })]}>
                <Text modifiers={[font({ size: 15 }), foregroundStyle(muted)]}>Set up later</Text>
              </Button>
            </VStack>
            </ScrollView>
          ) : (
            <VStack
              spacing={0}
              modifiers={[
                frame({ maxWidth: Infinity, maxHeight: Infinity }),
                padding({ horizontal: 32 }),
              ]}>
              <RNHostView matchContents>
                <ThinkingOrb
                  state="searching"
                  size={112}
                  theme={scheme}
                  paused={phase === 'done'}
                />
              </RNHostView>
              <Text modifiers={[font({ size: 17, weight: 'semibold' }), padding({ top: 28 })]}>
                {phase === 'done' ? `You're @${picker.saved}` : `Claiming @${picker.saved}`}
              </Text>
              <Text
                modifiers={[
                  font({ size: 15 }),
                  foregroundStyle(muted),
                  multilineTextAlignment('center'),
                  fixedSize({ horizontal: false, vertical: true }),
                  padding({ top: 6 }),
                ]}>
                {phase === 'done'
                  ? 'People can find and message you with this.'
                  : 'Just a moment.'}
              </Text>
            </VStack>
          )}
        </Group>
      </BottomSheet>
    </Host>
  );
}
