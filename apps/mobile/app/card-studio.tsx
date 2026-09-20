import * as React from 'react';
import { View, ScrollView, useWindowDimensions } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { Plus, Minus, ArrowLeftRight, Info, X } from 'lucide-react-native';
import { CARD_CATALOG, DEFAULT_CARD_PREFERENCES, type CardId } from '@lucidity/shared';
import { useCardStudio, useStudioMutation } from '@/hooks/useCardStudio';
import {
  StudioButton,
  StudioText,
  StudioScreen,
  StudioPanel,
  ui,
} from '@/components/card-studio/controls';
import { DeckMembership } from '@/components/card-studio/deck-membership';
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
  const carousel = React.useRef<VariantCarouselHandle>(null);
  const [index, setIndex] = React.useState(0);
  const [saving, setSaving] = React.useState(false);
  const [removed, setRemoved] = React.useState<{ id: CardId; index: number } | null>(null);
  const prefs = studio.data?.preferences ?? DEFAULT_CARD_PREFERENCES;
  const disabled = saving || write.pending || !studio.data;
  const selected = STUDIO_VARIANTS[index]!;
  const inDeck = prefs.order.includes(selected.id);
  const usingStyle = inDeck && prefs.styles[selected.id] === selected.style;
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
      setRemoved((previous) => (previous?.id === id ? null : previous));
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
      await write.preferences([
        { type: 'style', id: choice.id, style: choice.style },
        ...(!prefs.order.includes(choice.id) ? [{ type: 'add' as const, id: choice.id }] : []),
      ]);
      setRemoved((previous) => (previous?.id === choice.id ? null : previous));
    } catch {
      /* The mutation presents the error; keep the chosen preview available for retry. */
    } finally {
      setSaving(false);
    }
  };
  const removeButton = (id: CardId) => (
    <StudioButton
      label="Remove"
      accessibilityLabel={`Remove ${CARD_CATALOG.find((card) => card.id === id)!.name} from deck`}
      secondary
      disabled={disabled}
      onPress={() => {
        void remove(id);
      }}
      style={{ borderWidth: 1, borderColor: colors.dot, paddingHorizontal: 16 }}>
      <Minus size={18} color={colors.foreground} />
    </StudioButton>
  );
  return (
    <StudioScreen
      title="Card Studio"
      footer={
        <>
          {removed && (
            <View style={[ui.row, { gap: 4 }]}>
              <View style={{ flex: 1, paddingLeft: 8 }}>
                <StudioText size={13} bold>
                  {CARD_CATALOG.find((card) => card.id === removed.id)!.name} removed
                </StudioText>
                <StudioText size={12} muted>
                  Its data is safe.
                </StudioText>
              </View>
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
                style={{ paddingHorizontal: 12 }}
              />
              <StudioButton
                secondary
                accessibilityLabel="Dismiss removal message"
                onPress={() => setRemoved(null)}
                style={{ width: 44, paddingHorizontal: 0 }}>
                <X size={18} color={colors.muted} />
              </StudioButton>
            </View>
          )}
          <View style={[ui.row, { paddingHorizontal: 8, justifyContent: 'space-between' }]}>
            <StudioText size={13} bold style={{ flex: 1 }}>
              {selected.name} · {STYLE_LABELS[selected.style]}
            </StudioText>
            {studio.data && inDeck && !usingStyle && (
              <StudioText size={12} style={{ color: colors.success }}>
                {STYLE_LABELS[prefs.styles[selected.id]]} added
              </StudioText>
            )}
          </View>
          <View style={[ui.row, { gap: 8 }]}>
            {studio.data && usingStyle && !saving ? (
              <DeckMembership added style={{ flex: 1, minHeight: 48 }} />
            ) : (
              <StudioButton
                label={
                  saving
                    ? 'Saving your choice…'
                    : !studio.data
                      ? studio.isError
                        ? 'Your deck is unavailable'
                        : 'Loading your deck…'
                      : inDeck
                        ? `Use ${STYLE_LABELS[selected.style]} style`
                        : 'Add to deck'
                }
                accessibilityLabel={
                  studio.data && !saving
                    ? inDeck
                      ? `Use ${STYLE_LABELS[selected.style]} style for ${selected.name}`
                      : `Add ${selected.name}, ${STYLE_LABELS[selected.style]} style to deck`
                    : undefined
                }
                disabled={disabled}
                busy={saving}
                onPress={() => {
                  void applyVariant();
                }}
                style={{ flex: 1 }}>
                {!saving &&
                  studio.data &&
                  (inDeck ? (
                    <ArrowLeftRight size={18} color={colors.background} />
                  ) : (
                    <Plus size={18} color={colors.background} />
                  ))}
              </StudioButton>
            )}
            {studio.data && inDeck && removeButton(selected.id)}
          </View>
        </>
      }>
      {studio.isError && (
        <StudioPanel>
          <StudioText muted>
            {studio.data
              ? 'Showing your saved deck. Changes will sync when you reconnect.'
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
        preferences={studio.data?.preferences}
        width={Math.min(width, 640)}
        fontScale={fontScale}
      />
      <StudioText size={18} bold>
        Essentials
      </StudioText>
      {CARD_CATALOG.filter((card) => !card.styles).map((card) => {
        const added = studio.data?.preferences.order.includes(card.id);
        return (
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
            <View style={[ui.row, { gap: 8 }]}>
              {added ? (
                <>
                  <DeckMembership added style={{ flex: 1, minHeight: 48 }} />
                  {removeButton(card.id)}
                </>
              ) : (
                <StudioButton
                  label={
                    studio.data
                      ? 'Add to deck'
                      : studio.isError
                        ? 'Deck unavailable'
                        : 'Loading your deck…'
                  }
                  accessibilityLabel={studio.data ? `Add ${card.name} to deck` : undefined}
                  disabled={disabled}
                  onPress={() => {
                    void add(card.id);
                  }}
                  style={{ flex: 1 }}>
                  {studio.data && <Plus size={18} color={colors.background} />}
                </StudioButton>
              )}
            </View>
          </StudioPanel>
        );
      })}
      <StudioPanel>
        <StudioText bold size={20}>Explore new designs</StudioText>
        <StudioText muted>Use your references to create and review new Deck directions.</StudioText>
        <StudioButton label="Deck designer & automations" secondary onPress={() => router.push('/automations' as Href)} />
      </StudioPanel>
    </StudioScreen>
  );
}
