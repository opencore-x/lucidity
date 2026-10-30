import type { ReactNode } from 'react';
import { HStack, VStack, Image, Rectangle } from '@expo/ui/swift-ui';
import { fixedSize, foregroundStyle, frame, listRowBackground, listRowInsets, listRowSeparator, padding } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';

export function TaskTimelineRow({ last, comment, children }: { last: boolean; comment: boolean; children: ReactNode }) {
  const { colorScheme } = useColorScheme();
  const line = colorScheme === 'dark' ? '#48484A' : '#D1D1D6';
  return <HStack alignment="top" spacing={12} modifiers={[
    fixedSize({ horizontal: false, vertical: true }),
    listRowInsets({ top: 0, bottom: 0, leading: 16, trailing: 16 }),
    listRowSeparator('hidden'), listRowBackground('transparent'),
  ]}>
    <VStack spacing={6} modifiers={[frame({ width: 12 }), padding({ top: 18 })]}>
      <Image systemName={comment ? 'circle.fill' : 'circle'} size={8} color="#8E8E93" />
      {!last ? <Rectangle modifiers={[foregroundStyle(line), frame({ width: 0.5, maxHeight: Infinity })]} /> : null}
    </VStack>
    <VStack alignment="leading" spacing={4} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' }), padding({ bottom: 18 })]}>
      {children}
    </VStack>
  </HStack>;
}
