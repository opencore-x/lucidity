import * as React from 'react';
import { View, ScrollView, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowUp, ArrowDown, Plus, Check, LayoutGrid, Info } from 'lucide-react-native';
import { CARD_CATALOG, DEFAULT_CARD_PREFERENCES, type CardId } from '@lucidity/shared';
import { useCardStudio, useStudioMutation } from '@/hooks/useCardStudio';
import {
  StudioButton,
  StudioText,
  StudioScreen,
  StudioPanel,
  ui,
} from '@/components/card-studio/controls';
import type { NewCardId } from '@/components/card-studio/StudioCard';
import {
  VariantCarousel,
  STUDIO_VARIANTS,
  STYLE_LABELS,
  variantIndex,
  type VariantCarouselHandle,
} from '@/components/card-studio/variant-carousel';
import { useCardColors } from '@/components/native/deck/useCardColors';

export default function CardStudioScreen() {
  const studio = useCardStudio();
  const write = useStudioMutation();
  const colors = useCardColors();
  const router = useRouter();
  const { width, fontScale } = useWindowDimensions();
  const scroll = React.useRef<ScrollView>(null);
  const carousel = React.useRef<VariantCarouselHandle>(null);
  const [tab, setTab] = React.useState<'discover' | 'your-deck'>('discover');
  const [index, setIndex] = React.useState(0);
  const [saving, setSaving] = React.useState(false);
  const [removed, setRemoved] = React.useState<{ id: CardId; index: number } | null>(null);
  const prefs = studio.data?.preferences ?? DEFAULT_CARD_PREFERENCES;
  const disabled = saving || write.pending || !studio.data;
  const selected = STUDIO_VARIANTS[index]!;
  const inDeck = prefs.order.includes(selected.id);
  const usingStyle = inDeck && prefs.styles[selected.id] === selected.style;
  const switchTab = (next: typeof tab) => {
    setTab(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  };
  const remove = async (id: CardId) => {
    const index = prefs.order.indexOf(id);
    try {
      await write.preference({ type: 'remove', id });
      setRemoved({ id, index });
    } catch {
      /* The mutation shows the error. */
    }
  };
  const add = async (id: CardId) => {
    try {
      await write.preference({ type: 'add', id });
    } catch {
      /* Keep the preview available to retry. */
    }
  };
  const applyVariant = async () => {
    if (disabled || usingStyle) return;
    setSaving(true);
    // Capture the visible variant for the whole save, even if the user keeps browsing.
    const choice = selected;
    try {
      if (prefs.styles[choice.id] !== choice.style) {
        await write.preference({ type: 'style', id: choice.id, style: choice.style });
      }
      if (!prefs.order.includes(choice.id)) await write.preference({ type: 'add', id: choice.id });
    } catch {
      /* The mutation presents the error; keep the chosen preview available for retry. */
    } finally {
      setSaving(false);
    }
  };
  return (
    <StudioScreen
      title="Card Studio"
      scrollRef={scroll}
      footer={
        tab === 'discover' ? (
          <>
            <View style={[ui.row, { paddingHorizontal: 8, justifyContent: 'space-between' }]}>
              <StudioText size={13} bold style={{ flex: 1 }}>
                {selected.name} · {STYLE_LABELS[selected.style]}
              </StudioText>
              <StudioText size={12} muted>
                Free
              </StudioText>
            </View>
            <StudioButton
              label={
                saving
                  ? 'Saving your choice…'
                  : !studio.data
                    ? studio.isError
                      ? 'Your deck is unavailable'
                      : 'Loading your deck…'
                    : usingStyle
                      ? `Using ${STYLE_LABELS[selected.style]}`
                      : inDeck
                        ? `Use ${STYLE_LABELS[selected.style]} style`
                        : `Add ${STYLE_LABELS[selected.style]} to deck`
              }
              disabled={disabled || usingStyle}
              busy={saving}
              onPress={() => {
                void applyVariant();
              }}>
              {!saving &&
                (usingStyle ? (
                  <Check size={18} color={colors.background} />
                ) : !inDeck ? (
                  <Plus size={18} color={colors.background} />
                ) : null)}
            </StudioButton>
          </>
        ) : undefined
      }>
      <View style={ui.row}>
        <StudioButton
          label="Discover"
          secondary={tab !== 'discover'}
          selected={tab === 'discover'}
          onPress={() => switchTab('discover')}
          style={{ flex: 1 }}
        />
        <StudioButton
          label="Your deck"
          secondary={tab !== 'your-deck'}
          selected={tab === 'your-deck'}
          onPress={() => switchTab('your-deck')}
          style={{ flex: 1 }}
        />
      </View>
      {studio.isError && (
        <StudioPanel>
          <StudioText muted>
            {studio.data
              ? 'Showing your saved deck. Reconnect to save changes.'
              : 'We couldn’t load your deck.'}
          </StudioText>
          <StudioButton
            label="Try again"
            secondary
            onPress={() => {
              void studio.refetch();
            }}
          />
        </StudioPanel>
      )}
      {removed && (
        <StudioPanel>
          <View style={ui.row}>
            <StudioText style={{ flex: 1 }}>Card removed. Its data is safe.</StudioText>
            <StudioButton
              label="Undo"
              secondary
              disabled={disabled}
              onPress={() => {
                void write
                  .preference({ type: 'add', ...removed })
                  .then(() => setRemoved(null))
                  .catch(() => {});
              }}
            />
          </View>
        </StudioPanel>
      )}
      {tab === 'discover' ? (
        <>
          <ScrollView
            horizontal
            contentInsetAdjustmentBehavior="never"
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6 }}
            style={{ flexGrow: 0, flexShrink: 0 }}>
            {(['habits', 'focus', 'weekly-review'] as const).map((id) => (
              <StudioButton
                key={id}
                label={CARD_CATALOG.find((card) => card.id === id)!.name}
                secondary={selected.id !== id}
                selected={selected.id === id}
                onPress={() => {
                  carousel.current?.select(variantIndex(id, prefs.styles[id]));
                }}
                style={{ paddingHorizontal: 12 }}
              />
            ))}
          </ScrollView>
          <VariantCarousel
            ref={carousel}
            index={index}
            onSelect={setIndex}
            preferences={prefs}
            width={Math.min(width, 640)}
            fontScale={fontScale}
          />
          <StudioText size={18} bold>
            Essentials
          </StudioText>
          {CARD_CATALOG.filter((card) => !card.styles).map((card) => (
            <StudioPanel key={card.id}>
              <View style={ui.row}>
                <StudioText size={19} bold style={{ flex: 1 }}>
                  {card.name}
                </StudioText>
                <StudioButton
                  secondary
                  accessibilityLabel={`About ${card.name}`}
                  onPress={() => router.push({ pathname: '/card-info', params: { id: card.id } })}
                  style={{ paddingHorizontal: 10 }}>
                  <Info size={20} color={colors.muted} />
                </StudioButton>
              </View>
              <StudioText muted>{card.description}</StudioText>
              <View style={ui.row}>
                <StudioButton
                  label={prefs.order.includes(card.id) ? 'Added' : 'Add card'}
                  secondary={prefs.order.includes(card.id)}
                  disabled={disabled || prefs.order.includes(card.id)}
                  onPress={() => {
                    void add(card.id);
                  }}
                  style={{ flex: 1 }}>
                  {prefs.order.includes(card.id) ? (
                    <Check size={16} color={colors.foreground} />
                  ) : (
                    <Plus size={16} color={colors.background} />
                  )}
                </StudioButton>
              </View>
            </StudioPanel>
          ))}
        </>
      ) : (
        <>
          <StudioText muted>
            Cards appear in this order. Removing one keeps its history and connections.
          </StudioText>
          {!prefs.order.length && (
            <StudioPanel>
              <LayoutGrid color={colors.muted} size={32} />
              <StudioText size={22} bold>
                A little room for something new.
              </StudioText>
              <StudioButton label="Discover cards" onPress={() => switchTab('discover')} />
            </StudioPanel>
          )}
          {prefs.order.map((id, index) => (
            <StudioPanel key={id}>
              <StudioText size={20} bold>
                {CARD_CATALOG.find((card) => card.id === id)!.name}
              </StudioText>
              {CARD_CATALOG.find((card) => card.id === id)!.styles && (
                <StudioButton
                  label={`Change ${STYLE_LABELS[prefs.styles[id as NewCardId]]} style`}
                  secondary
                  onPress={() => {
                    setIndex(variantIndex(id as NewCardId, prefs.styles[id as NewCardId]));
                    switchTab('discover');
                  }}
                />
              )}
              <View style={[ui.row, { flexWrap: 'wrap' }]}>
                <StudioButton
                  secondary
                  accessibilityLabel={`Move ${id} up`}
                  disabled={disabled || index === 0}
                  onPress={() => {
                    void write
                      .preference({ type: 'move', id, before: prefs.order[index - 1]! })
                      .catch(() => {});
                  }}
                  style={{ paddingHorizontal: 12 }}>
                  <ArrowUp size={20} color={colors.foreground} />
                </StudioButton>
                <StudioButton
                  secondary
                  accessibilityLabel={`Move ${id} down`}
                  disabled={disabled || index === prefs.order.length - 1}
                  onPress={() => {
                    void write
                      .preference({ type: 'move', id, before: prefs.order[index + 2] ?? null })
                      .catch(() => {});
                  }}
                  style={{ paddingHorizontal: 12 }}>
                  <ArrowDown size={20} color={colors.foreground} />
                </StudioButton>
                <StudioButton
                  label="Details"
                  secondary
                  onPress={() => router.push({ pathname: '/card-info', params: { id } })}
                  style={{ paddingHorizontal: 12 }}
                />
                <StudioButton
                  label="Remove"
                  secondary
                  disabled={disabled}
                  onPress={() => {
                    void remove(id);
                  }}
                  style={{ paddingHorizontal: 10 }}
                />
              </View>
            </StudioPanel>
          ))}
        </>
      )}
    </StudioScreen>
  );
}
