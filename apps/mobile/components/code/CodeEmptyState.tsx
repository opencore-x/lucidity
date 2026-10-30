import * as React from 'react';
import { useAssets } from 'expo-asset';
import { HStack, Image, Overlay, Spacer, Text, VStack, ZStack } from '@expo/ui/swift-ui';
import {
  accessibilityHidden,
  aspectRatio,
  font,
  foregroundStyle,
  frame,
  glassEffect,
  multilineTextAlignment,
  onGeometryChange,
  opacity,
  padding,
  resizable,
} from '@/lib/ui/modifiers';

export function CodeEmptyState({
  tip,
  scheme,
  topInset,
  bottomInset,
  gutter,
}: {
  tip: string;
  scheme: 'light' | 'dark';
  topInset: number;
  bottomInset: number;
  gutter: number;
}) {
  const [assets] = useAssets([
    require('@/assets/images/lucidity-mark-ink.png'),
    require('@/assets/images/lucidity-mark-chalk.png'),
  ]);
  const uri = assets?.[scheme === 'dark' ? 1 : 0].localUri;
  const [height, setHeight] = React.useState(0);
  const [tipHeight, setTipHeight] = React.useState(0);

  return (
    // An overlay cannot increase its parent's minimum height. The mark, tip and
    // reserved chrome otherwise push the composer below the keyboard on phones.
    <Overlay>
      <Spacer modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]} />
      <Overlay.Content>
        <ZStack
          modifiers={[
            frame({ maxWidth: Infinity, maxHeight: Infinity }),
            onGeometryChange(({ height: next }) => setHeight(next)),
            padding({
              top: topInset + 16,
              bottom: bottomInset,
              horizontal: gutter + 24,
            }),
          ]}
        >
          {uri ? (
            <Image
              uiImage={uri}
              modifiers={[
                resizable(),
                aspectRatio({ contentMode: 'fit' }),
                frame({ width: 96, height: 96 }),
                opacity(height / 2 - tipHeight > 64 ? 0.16 : 0),
                accessibilityHidden(true),
              ]}
            />
          ) : null}
          <VStack
            spacing={0}
            modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}
          >
            <Spacer />
            <HStack
              spacing={8}
              modifiers={[
                padding({ horizontal: 16, vertical: 12 }),
                glassEffect({ glass: { variant: 'regular' }, shape: 'capsule' }),
                frame({ maxWidth: 520 }),
                onGeometryChange(({ height: next }) => setTipHeight(next)),
              ]}
            >
              <Image
                systemName="sparkles"
                size={14}
                color="#0A84FF"
                modifiers={[accessibilityHidden(true)]}
              />
              <Text
                modifiers={[
                  font({ size: 14 }),
                  foregroundStyle('secondary'),
                  multilineTextAlignment('center'),
                ]}
              >
                {tip}
              </Text>
            </HStack>
          </VStack>
        </ZStack>
      </Overlay.Content>
    </Overlay>
  );
}
