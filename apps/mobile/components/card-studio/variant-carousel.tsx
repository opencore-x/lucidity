import * as React from 'react';
import { ScrollView, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useReducedMotion } from 'react-native-reanimated';
import {
  CARD_CATALOG,
  type CardPreferences,
  type CardStyle,
  type StyledCardId,
} from '@lucidity/shared';
import { useCardColors } from '@/components/native/deck/useCardColors';
import { StudioCard } from './StudioCard';
import { HabitContributionPreview, useHabitContributionPreview } from './habit-contribution-card';
import { StudioButton, StudioText, ui } from './controls';
import { DeckMembership } from './deck-membership';
import { GoalPreview } from '@/components/goals/goal-preview';

export const STYLE_LABELS = { glance: 'Glance', act: 'Act' } as const;
export const STUDIO_VARIANTS = (
  ['goals', 'habit-contributions', 'habits', 'focus', 'weekly-review'] as const
).flatMap((id) =>
  (['glance', 'act'] as const).map((style) => ({
    id,
    style,
    key: `${id}-${style}`,
    name: CARD_CATALOG.find((card) => card.id === id)!.name,
  }))
);

export function variantIndex(id: StyledCardId, style: CardStyle) {
  return STUDIO_VARIANTS.findIndex((variant) => variant.id === id && variant.style === style);
}

export interface VariantCarouselHandle {
  select: (index: number) => void;
}

/** All variants share one strip; browsing never writes card preferences. */
export const VariantCarousel = React.forwardRef<
  VariantCarouselHandle,
  {
    index: number;
    onSelect: (index: number) => void;
    preferences?: CardPreferences;
    width: number;
    fontScale: number;
  }
>(function VariantCarousel({ index, onSelect, preferences, width, fontScale }, ref) {
  const habitPreview = useHabitContributionPreview();
  const colors = useCardColors();
  const reduceMotion = useReducedMotion();
  const scroll = React.useRef<ScrollView>(null);
  const previousWidth = React.useRef(0);
  const target = React.useRef<number | null>(null);
  const cardWidth = Math.min(360, Math.max(300, width - 64));
  const gap = 16;
  const stride = cardWidth + gap;
  const inset = (width - cardWidth) / 2;
  const height = Math.round(Math.max(480, (cardWidth * 4) / 3) * fontScale);
  const selected = STUDIO_VARIANTS[index]!;
  const inDeck = preferences?.order.includes(selected.id) ?? false;
  const savedStyle = preferences?.styles[selected.id];
  const select = React.useCallback(
    (next: number) => {
      const valid = Math.max(0, Math.min(STUDIO_VARIANTS.length - 1, next));
      target.current = valid;
      onSelect(valid);
      scroll.current?.scrollTo({ x: valid * stride, animated: !reduceMotion });
    },
    [onSelect, reduceMotion, stride]
  );
  React.useImperativeHandle(ref, () => ({ select }), [select]);

  React.useEffect(() => {
    // Rotation keeps the same variant. Selection updates
    // during a swipe must not drive scrollTo and interrupt the user's gesture.
    if (previousWidth.current === width) return;
    previousWidth.current = width;
    target.current = index;
    scroll.current?.scrollTo({ x: index * stride, animated: false });
  }, [width, index, stride]);

  const trackScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const offset = event.nativeEvent.contentOffset.x;
    if (target.current !== null) {
      if (Math.abs(offset - target.current * stride) > 1) return;
      target.current = null;
    }
    const next = Math.max(0, Math.min(STUDIO_VARIANTS.length - 1, Math.round(offset / stride)));
    if (next !== index) onSelect(next);
  };

  return (
    <View style={{ marginHorizontal: -20, width, gap: 12 }}>
      <View style={[ui.row, { paddingHorizontal: 20, justifyContent: 'space-between' }]}>
        <StudioText size={13} muted style={{ flex: 1 }}>
          Swipe to compare · example data
        </StudioText>
        <StudioText size={13} muted>
          {index + 1} / {STUDIO_VARIANTS.length}
        </StudioText>
      </View>
      <View style={[ui.row, { marginHorizontal: inset + 4, minHeight: 28 }]}>
        <StudioText bold style={{ flex: 1 }}>
          {STYLE_LABELS[selected.style]}
        </StudioText>
        {preferences && (
          <DeckMembership
            added={inDeck}
            label={
              inDeck && savedStyle !== selected.style
                ? `${STYLE_LABELS[savedStyle!]} added`
                : undefined
            }
          />
        )}
      </View>
      <ScrollView
        ref={scroll}
        testID="card-variant-carousel"
        horizontal
        directionalLockEnabled
        contentInsetAdjustmentBehavior="never"
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        snapToInterval={stride}
        snapToAlignment="start"
        disableIntervalMomentum
        onScrollBeginDrag={() => {
          target.current = null;
        }}
        onScroll={trackScroll}
        scrollEventThrottle={32}
        contentContainerStyle={{ paddingHorizontal: inset, gap }}
        // Bound the viewport itself, not only its children. Nested native scroll
        // views must keep the full preview height while the page scrolls vertically.
        style={{ height, flexGrow: 0, flexShrink: 0 }}>
        {STUDIO_VARIANTS.map((variant, i) => (
          <View
            key={variant.key}
            testID={`variant-${variant.key}`}
            aria-hidden={i !== index}
            accessibilityElementsHidden={i !== index}
            importantForAccessibility={i === index ? 'auto' : 'no-hide-descendants'}
            style={{ width: cardWidth, height }}>
            {variant.id === 'goals' ? (
              <GoalPreview
                variant={variant.style}
                onFlip={() =>
                  select(variantIndex('goals', variant.style === 'glance' ? 'act' : 'glance'))
                }
              />
            ) : variant.id === 'habit-contributions' ? (
              <HabitContributionPreview
                state={habitPreview}
                variant={variant.style}
                onFlip={() =>
                  select(variantIndex(variant.id, variant.style === 'glance' ? 'act' : 'glance'))
                }
              />
            ) : (
              <StudioCard id={variant.id} variant={variant.style} preview />
            )}
          </View>
        ))}
      </ScrollView>
      <View style={[ui.row, { paddingHorizontal: 20 }]}>
        <StudioButton
          secondary
          accessibilityLabel="Previous variant"
          disabled={index === 0}
          onPress={() => select(index - 1)}
          style={{ width: 44, minHeight: 44, paddingHorizontal: 0 }}>
          <ChevronLeft color={colors.foreground} size={20} />
        </StudioButton>
        <StudioText size={13} muted style={{ flex: 1, textAlign: 'center' }}>
          {selected.style === 'glance'
            ? 'A quiet summary, with one next step.'
            : 'More to do, right from your card.'}
        </StudioText>
        <StudioButton
          secondary
          accessibilityLabel="Next variant"
          disabled={index === STUDIO_VARIANTS.length - 1}
          onPress={() => select(index + 1)}
          style={{ width: 44, minHeight: 44, paddingHorizontal: 0 }}>
          <ChevronRight color={colors.foreground} size={20} />
        </StudioButton>
      </View>
    </View>
  );
});
