import type { ReactNode } from 'react';
import { VStack } from '@expo/ui/swift-ui';
import { isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useColorScheme } from '@/hooks/useColorScheme';
import { background, frame, glassEffect, padding, shapes, type ModifierConfig } from '@/lib/ui/modifiers';

const SURFACE = { light: '#FFFFFF', dark: '#1C1C1E' } as const;
const HAS_LIQUID_GLASS = isGlassEffectAPIAvailable() && isLiquidGlassAvailable();

/** Shared native surface for Code, Lucid, Messages and task entry. */
export function ComposerCard({ children, opaque = false, modifiers = [] }: {
  children: ReactNode;
  /** Inline task entry can request a solid backing over its transparent list host. */
  opaque?: boolean;
  modifiers?: ModifierConfig[];
}) {
  const { colorScheme } = useColorScheme();
  return (
    <VStack spacing={10} alignment="leading" modifiers={[
      frame({ maxWidth: Infinity }),
      padding({ horizontal: 16, vertical: 12 }),
      background(
        opaque || !HAS_LIQUID_GLASS ? SURFACE[colorScheme] : 'transparent',
        shapes.roundedRectangle({ cornerRadius: 22 }),
      ),
      glassEffect({
        glass: { variant: 'regular', interactive: true },
        shape: 'roundedRectangle',
        cornerRadius: 22,
      }),
      ...modifiers,
    ]}>
      {children}
    </VStack>
  );
}
