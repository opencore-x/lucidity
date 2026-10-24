import * as React from 'react';
import { useWindowDimensions } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { Host, BottomSheet, Group, VStack, HStack, ZStack, Spacer, Text, Button, Image, ProgressView, ScrollView, RNHostView } from '@expo/ui/swift-ui';
import { frame, padding, font, foregroundStyle, presentationDetents, presentationDragIndicator, fixedSize,
  progressViewStyle, tint, accessibilityLabel, accessibilityValue, accessibilityIdentifier, disabled, animation, Animation, opacity, accessibilityHidden } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useAiUsage } from '@/hooks/useAiUsage';
import { usageRows } from '@/lib/aiUsage';
import { useUsageSheetStore } from '@/stores/usageSheetStore';
import { ThinkingOrb } from '@/components/native/thinking-orb';

/** One native sheet, with scrolling for additional provider windows and large text. */
export function UsageSheet() {
  const { isPresented, close } = useUsageSheetStore();
  const { sections, loading, refreshing, refresh, now } = useAiUsage(isPresented);
  const { colorScheme } = useColorScheme();
  const { width, fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const reduced = useReducedMotion();
  const muted = colorScheme === 'dark' ? '#AEAEB2' : '#636366';
  const accent = colorScheme === 'dark' ? '#D1D1D6' : '#48484A';
  const rows = sections.flatMap(s => usageRows(s, now));
  return (
    <Host style={{ position: 'absolute' }} pointerEvents="none" colorScheme={colorScheme}>
      <BottomSheet isPresented={isPresented} onIsPresentedChange={open => { if (!open) close(); }}>
        <Group modifiers={[presentationDetents(largeText ? ['large'] : [{ height: Math.min(460, Math.max(360, width)) }, 'large']), presentationDragIndicator('visible')]}>
          <VStack spacing={0} modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
            <HStack modifiers={[padding({ horizontal: 24, top: 26, bottom: 20 })]}>
              <Text modifiers={[font({ size: 24, weight: 'bold' }), fixedSize({ horizontal: false, vertical: true })]}>Usage</Text>
              <Spacer />
              <Button onPress={refresh} modifiers={[disabled(refreshing), accessibilityIdentifier('usage-refresh'), accessibilityLabel('Refresh usage'), frame({ minWidth: 44, minHeight: 44 })]}>
                {largeText ? <Image systemName="arrow.clockwise" size={24} /> : <Text>Refresh</Text>}
              </Button>
            </HStack>
            <ZStack modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity }), animation(Animation.easeInOut({ duration: reduced ? 0 : 0.2 }), loading)]}>
              <ScrollView modifiers={[opacity(loading ? 0 : 1), accessibilityHidden(loading)]}>
                <VStack alignment="leading" spacing={24} modifiers={[padding({ horizontal: 24, bottom: 24 }), frame({ maxWidth: Infinity, alignment: 'leading' })]}>
                  {rows.map(row => (
                    <VStack key={row.id} alignment="leading" spacing={8} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
                      {largeText ? (
                        <VStack alignment="leading" spacing={4}>
                          <Text modifiers={[font({ size: 17, weight: 'semibold' }), fixedSize({ horizontal: false, vertical: true })]}>{row.title}</Text>
                          <Text modifiers={[font({ size: 14 }), foregroundStyle(muted), fixedSize({ horizontal: false, vertical: true })]}>{row.percentage}</Text>
                        </VStack>
                      ) : (
                        <HStack spacing={12}>
                          <Text modifiers={[font({ size: 17, weight: 'semibold' })]}>{row.title}</Text>
                          <Spacer />
                          <Text modifiers={[font({ size: 14 }), foregroundStyle(muted)]}>{row.percentage}</Text>
                        </HStack>
                      )}
                      {row.progress !== null ? <ProgressView value={row.progress} modifiers={[progressViewStyle('linear'), tint(accent),
                        accessibilityLabel(`${row.title} ${row.period}`), accessibilityValue(row.percentage)]} /> : null}
                      <Text modifiers={[font({ size: 12 }), foregroundStyle(muted), fixedSize({ horizontal: false, vertical: true })]}>
                        {row.period ? `${row.period} · ${row.detail}` : row.detail}
                      </Text>
                    </VStack>
                  ))}
                </VStack>
              </ScrollView>
              {loading ? (
                <VStack spacing={20} modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity }), padding({ bottom: 40 })]}>
                  <RNHostView matchContents><ThinkingOrb state="searching" size={112} theme={colorScheme} paused={reduced || !isPresented} /></RNHostView>
                  <Text modifiers={[font({ size: 15 }), foregroundStyle(muted)]}>Checking usage…</Text>
                </VStack>
              ) : null}
            </ZStack>
          </VStack>
        </Group>
      </BottomSheet>
    </Host>
  );
}
