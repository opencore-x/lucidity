import * as React from 'react';
import { View, ScrollView, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import { ArrowUp, ArrowDown, Plus, Check, LayoutGrid, Info } from 'lucide-react-native';
import {
  CARD_CATALOG,
  DEFAULT_CARD_PREFERENCES,
  type CardId,
  type CardStyle,
} from '@lucidity/shared';
import { useCardStudio, useStudioMutation } from '@/hooks/useCardStudio';
import {
  StudioButton,
  StudioText,
  StudioScreen,
  StudioPanel,
  ui,
} from '@/components/card-studio/controls';
import { StudioCard, type NewCardId } from '@/components/card-studio/StudioCard';
import { useCardColors } from '@/components/native/deck/useCardColors';

export default function CardStudioScreen() {
  const studio = useCardStudio();
  const write = useStudioMutation();
  const colors = useCardColors();
  const router = useRouter();
  const { width } = useWindowDimensions();
  const scroll = React.useRef<ScrollView>(null);
  const [tab, setTab] = React.useState<'discover' | 'your-deck'>('discover');
  const [preview, setPreview] = React.useState<NewCardId>('habits');
  const [variant, setVariant] = React.useState<CardStyle>('act');
  const [removed, setRemoved] = React.useState<{ id: CardId; index: number } | null>(null);
  const prefs = studio.data?.preferences ?? DEFAULT_CARD_PREFERENCES;
  const disabled = write.pending || !studio.data;
  const selected = CARD_CATALOG.find((card) => card.id === preview)!;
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
      if (id === preview) await write.preference({ type: 'style', id: preview, style: variant });
      await write.preference({ type: 'add', id });
    } catch {
      /* Keep the preview available to retry. */
    }
  };
  return (
    <StudioScreen title="Card Studio" scrollRef={scroll}>
      <StudioText size={30} bold>
        A deck that feels{'\n'}like you.
      </StudioText>
      <StudioText muted>
        Small windows into what matters. Pick a few, change them any time. Every card is free.
      </StudioText>
      <View style={ui.row}>
        <StudioButton
          label="Discover"
          secondary={tab !== 'discover'}
          onPress={() => setTab('discover')}
          style={{ flex: 1 }}
        />
        <StudioButton
          label="Your deck"
          secondary={tab !== 'your-deck'}
          onPress={() => setTab('your-deck')}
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
          <StudioText size={18} bold>
            Make room for a little progress
          </StudioText>
          <View style={[ui.row, { flexWrap: 'wrap', gap: 8 }]}>
            {(['habits', 'focus', 'weekly-review'] as const).map((id) => (
              <StudioButton
                key={id}
                label={CARD_CATALOG.find((card) => card.id === id)!.name}
                secondary={preview !== id}
                onPress={() => {
                  setPreview(id);
                  setVariant(prefs.styles[id]);
                }}
                style={{ paddingHorizontal: 14 }}
              />
            ))}
          </View>
          <View style={ui.row}>
            {(['glance', 'act'] as const).map((style) => (
              <StudioButton
                key={style}
                label={style === 'glance' ? 'Glance' : 'Act'}
                secondary={variant !== style}
                onPress={() => setVariant(style)}
                style={{ flex: 1 }}
              />
            ))}
          </View>
          <StudioText size={13} muted>
            {variant === 'glance'
              ? 'A quiet summary, with one next step.'
              : 'More you can do without leaving the card.'}{' '}
            Preview with example data.
          </StudioText>
          <View style={{ height: Math.max(460, (Math.min(width - 40, 400) * 4) / 3) }}>
            <StudioCard id={preview} variant={variant} preview />
          </View>
          <StudioText muted>{selected.description}</StudioText>
          {prefs.order.includes(preview) ? (
            <StudioButton
              label={
                prefs.styles[preview] === variant
                  ? 'Added to your deck'
                  : `Use ${variant === 'act' ? 'Act' : 'Glance'} style`
              }
              disabled={disabled || prefs.styles[preview] === variant}
              onPress={() => {
                void write
                  .preference({ type: 'style', id: preview, style: variant })
                  .catch(() => {});
              }}
            />
          ) : (
            <StudioButton
              label="Add to your deck"
              disabled={disabled}
              onPress={() => {
                void add(preview);
              }}>
              <Plus size={18} color={colors.background} />
            </StudioButton>
          )}
          <StudioText size={18} bold>
            All cards
          </StudioText>
          {CARD_CATALOG.map((card) => (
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
                {card.styles && (
                  <StudioButton
                    label="Preview"
                    secondary
                    onPress={() => {
                      setPreview(card.id as NewCardId);
                      setVariant(prefs.styles[card.id as NewCardId]);
                      scroll.current?.scrollTo({ y: 0, animated: true });
                    }}
                  />
                )}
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
              <StudioButton label="Discover cards" onPress={() => setTab('discover')} />
            </StudioPanel>
          )}
          {prefs.order.map((id, index) => (
            <StudioPanel key={id}>
              <StudioText size={20} bold>
                {CARD_CATALOG.find((card) => card.id === id)!.name}
              </StudioText>
              <View style={ui.row}>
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
