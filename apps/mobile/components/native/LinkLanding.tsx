import * as React from 'react';
import { Section, HStack, VStack, Spacer, Button, Image, Text as UIText } from '@expo/ui/swift-ui';
import {
  frame,
  font,
  foregroundStyle,
  buttonStyle,
  contentShape,
  shapes,
  padding,
  multilineTextAlignment,
} from '@/lib/ui/modifiers';

/** The pieces shared by the screens a link lands on: /invite and /join. */

export const LINK_MUTED = '#8E8E93';

/**
 * Every terminal state of those screens — expired, revoked, already used, joined —
 * is one sentence and at most one button. Shared so they read as the same screen
 * rather than near-identical ones that drifted.
 */
export function LinkMessage({
  title,
  detail,
  action,
  accent,
}: {
  title: string;
  detail?: string;
  action?: { label: string; onPress: () => void };
  accent?: string;
}) {
  return (
    <>
      <Section>
        <VStack spacing={10} modifiers={[padding({ vertical: 24 })]}>
          <UIText
            modifiers={[font({ size: 20, weight: 'semibold' }), multilineTextAlignment('center')]}>
            {title}
          </UIText>
          {detail ? (
            <UIText
              modifiers={[
                font({ size: 15 }),
                foregroundStyle(LINK_MUTED),
                multilineTextAlignment('center'),
              ]}>
              {detail}
            </UIText>
          ) : null}
        </VStack>
      </Section>
      {action ? (
        <Section>
          <Button onPress={action.onPress} modifiers={[buttonStyle('plain')]}>
            <HStack modifiers={[contentShape(shapes.rectangle())]}>
              <Spacer />
              <UIText
                modifiers={[
                  font({ size: 17, weight: 'semibold' }),
                  ...(accent ? [foregroundStyle(accent)] : []),
                ]}>
                {action.label}
              </UIText>
              <Spacer />
            </HStack>
          </Button>
        </Section>
      ) : null}
    </>
  );
}

/** The two ways in for someone who opened the link signed out. */
export function SignInChoices({
  accent,
  onChoose,
}: {
  accent: string;
  onChoose: (mode: 'sign-in' | 'sign-up') => void;
}) {
  return (
    <>
      <Button onPress={() => onChoose('sign-up')} modifiers={[buttonStyle('plain')]}>
        <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
          <Image
            systemName="person.crop.circle.badge.plus"
            size={17}
            color={accent}
            modifiers={[frame({ width: 26, alignment: 'center' })]}
          />
          <UIText modifiers={[font({ size: 17, weight: 'semibold' })]}>Create an account</UIText>
          <Spacer />
        </HStack>
      </Button>
      <Button onPress={() => onChoose('sign-in')} modifiers={[buttonStyle('plain')]}>
        <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
          <Image
            systemName="arrow.right.to.line"
            size={17}
            color={accent}
            modifiers={[frame({ width: 26, alignment: 'center' })]}
          />
          <UIText>I already have one</UIText>
          <Spacer />
        </HStack>
      </Button>
    </>
  );
}

export function NotNowSection({ onPress }: { onPress: () => void }) {
  return (
    <Section>
      <Button onPress={onPress} modifiers={[buttonStyle('plain')]}>
        <HStack modifiers={[contentShape(shapes.rectangle())]}>
          <Spacer />
          <UIText modifiers={[foregroundStyle(LINK_MUTED)]}>Not now</UIText>
          <Spacer />
        </HStack>
      </Button>
    </Section>
  );
}
