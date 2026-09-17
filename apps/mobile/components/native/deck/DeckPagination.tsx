import * as React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { CARD_COLORS } from './cardTokens';
import type { DeckPage } from './types';

/** One accessible page control shared by the native iOS and Android pagers. */
export function DeckPagination({
  pages,
  index,
  onSelect,
  scheme,
}: {
  pages: Pick<DeckPage, 'id' | 'title'>[];
  index: number;
  onSelect: (index: number) => void;
  scheme: 'light' | 'dark';
}) {
  const colors = CARD_COLORS[scheme];
  const control = React.useRef<View>(null);
  const glass = isGlassEffectAPIAvailable() && isLiquidGlassAvailable();
  if (pages.length === 0) return null;
  const select = (next: number) => onSelect(Math.max(0, Math.min(pages.length - 1, next)));
  return (
    <View style={styles.row}>
      <Pressable
        ref={control}
        accessibilityRole="adjustable"
        accessibilityLabel="Dashboard cards"
        aria-valuemin={1}
        aria-valuemax={pages.length}
        aria-valuenow={index + 1}
        aria-valuetext={`${pages[index]?.title}, ${index + 1} of ${pages.length}`}
        accessibilityHint="Swipe up or down to change cards"
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === 'increment') select(index + 1);
          if (nativeEvent.actionName === 'decrement') select(index - 1);
        }}
        onPress={({ nativeEvent }) => {
          const tapX = nativeEvent.pageX;
          control.current?.measure((_x, _y, width, _height, pageX) => {
            if (width > 24)
              select(Math.floor(((tapX - pageX - 12) / (width - 24)) * pages.length));
          });
        }}
        style={[styles.control, { width: pages.length * 20 + 24 }]}>
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {glass ? (
            <GlassView colorScheme={scheme} glassEffectStyle="regular" style={styles.capsule} />
          ) : (
            <View
              style={[
                styles.capsule,
                {
                  backgroundColor: colors.background,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: colors.track,
                },
              ]}
            />
          )}
        </View>
        <View pointerEvents="none" style={styles.dots}>
          {pages.map((page, i) => (
            <View key={page.id} style={styles.slot}>
              <View
                style={[
                  styles.dot,
                  {
                    backgroundColor: i === index ? colors.dotActive : colors.dot,
                    transform: [{ scale: i === index ? 1 : 0.8 }],
                  },
                ]}
              />
            </View>
          ))}
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { alignItems: 'center', paddingHorizontal: 24, paddingTop: 4 },
  control: { height: 44, maxWidth: '100%', justifyContent: 'center', paddingHorizontal: 12 },
  capsule: { position: 'absolute', top: 7, bottom: 7, left: 0, right: 0, borderRadius: 20 },
  dots: { flexDirection: 'row', alignItems: 'center' },
  slot: { flex: 1, alignItems: 'center' },
  dot: { width: 7, height: 7, borderRadius: 4 },
});
