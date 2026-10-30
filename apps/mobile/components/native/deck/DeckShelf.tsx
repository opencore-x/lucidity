import * as React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { DeckCardLayout } from './DeckCardLayout';
import { DeckTile } from './DeckTile';
import { shelfAnchorOffset, shelfGeometry } from './deckLayout';
import { useCardColors } from './useCardColors';
import { FONTS } from '@/lib/fonts';
import type { DeckPage } from './types';

/** Two shelves on roomy windows, one on short windows or with larger text. */
export function DeckShelf({
  pages,
  width,
  availableHeight,
  fontScale,
  scheme,
}: {
  pages: DeckPage[];
  width: number;
  availableHeight: number;
  fontScale: number;
  scheme: 'light' | 'dark';
}) {
  const geometry = React.useMemo(
    () => shelfGeometry(width, availableHeight, fontScale, pages.length),
    [width, availableHeight, fontScale, pages.length]
  );
  const { rows, cardWidth, cardHeight, stride, columns, contentWidth, height } = geometry;
  const scroll = React.useRef<ScrollView>(null);
  const anchor = React.useRef(pages[0]?.id);
  const offset = React.useRef(0);
  const [position, setPosition] = React.useState(0);
  const colors = useCardColors();
  const reduceMotion = useReducedMotion();
  const ids = pages.map((page) => page.id);
  const identity = JSON.stringify(ids);
  const maxOffset = Math.max(0, contentWidth - width);

  React.useEffect(() => {
    const next = shelfAnchorOffset(JSON.parse(identity) as string[], anchor.current, geometry);
    offset.current = next;
    setPosition(next);
    scroll.current?.scrollTo({ x: next, animated: false });
    // Preserve the visible card when rotation, window resizing or card order changes.
  }, [identity, geometry]);

  const move = (direction: number) => {
    const next = Math.max(0, Math.min(maxOffset, offset.current + direction * stride));
    offset.current = next;
    setPosition(next);
    anchor.current = pages[Math.min(pages.length - 1, Math.floor(next / stride) * rows)]?.id;
    scroll.current?.scrollTo({ x: next, animated: !reduceMotion });
  };
  const firstColumn = Math.min(columns - 1, Math.floor(position / stride));
  const lastColumn = Math.min(columns, Math.floor((position + width - 16 + 1) / stride));
  return (
    <View style={{ width }} testID="dashboard-shelves">
      <ScrollView
        ref={scroll}
        horizontal
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        contentInsetAdjustmentBehavior="never"
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        onScroll={({ nativeEvent }) => {
          const x = Math.max(0, nativeEvent.contentOffset.x);
          offset.current = x;
          anchor.current = pages[Math.min(pages.length - 1, Math.floor(x / stride) * rows)]?.id;
        }}
        onScrollEndDrag={({ nativeEvent }) => setPosition(Math.max(0, nativeEvent.contentOffset.x))}
        onMomentumScrollEnd={({ nativeEvent }) =>
          setPosition(Math.max(0, nativeEvent.contentOffset.x))
        }
        style={{ height }}
        contentContainerStyle={{ width: contentWidth, height }}>
        {pages.map((page, index) => (
          // Flat, stable keys keep edits and flip state mounted when the row count changes.
          <View
            key={page.id}
            style={{
              position: 'absolute',
              left: 16 + Math.floor(index / rows) * stride,
              top: (index % rows) * (cardHeight + 16),
              width: cardWidth,
              height: cardHeight,
            }}>
            <DeckCardLayout.Provider value={{ width: cardWidth, height: cardHeight }}>
              <DeckTile width={cardWidth} height={cardHeight} scheme={scheme}>
                {page.render()}
              </DeckTile>
            </DeckCardLayout.Provider>
          </View>
        ))}
      </ScrollView>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 12,
          paddingTop: 8,
        }}>
        <Pressable
          onPress={() => move(-1)}
          disabled={position <= 1}
          accessibilityRole="button"
          accessibilityLabel="Previous deck column"
          accessibilityState={{ disabled: position <= 1 }}
          style={{
            width: 44,
            height: 44,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: position <= 1 ? 0.3 : 1,
          }}>
          <ChevronLeft size={20} color={colors.foreground} />
        </Pressable>
        <Text style={{ fontFamily: FONTS.medium, fontSize: 13, color: colors.muted }}>
          {Math.max(1, firstColumn + 1)}–{Math.max(firstColumn + 1, lastColumn)} of {columns}
        </Text>
        <Pressable
          onPress={() => move(1)}
          disabled={position >= maxOffset - 1}
          accessibilityRole="button"
          accessibilityLabel="Next deck column"
          accessibilityState={{ disabled: position >= maxOffset - 1 }}
          style={{
            width: 44,
            height: 44,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: position >= maxOffset - 1 ? 0.3 : 1,
          }}>
          <ChevronRight size={20} color={colors.foreground} />
        </Pressable>
      </View>
    </View>
  );
}
