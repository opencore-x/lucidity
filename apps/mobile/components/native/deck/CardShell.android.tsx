import { useDeckCardLayout } from '@/components/native/deck/DeckCardLayout';
import * as React from 'react';
import { Info } from 'lucide-react-native';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { FONTS } from '@/lib/fonts';
import { CARD_RADIUS, CARD_PADDING, CARD_BOTTOM_PADDING, type CardAction } from './cardTokens';
import { useCardColors } from './useCardColors';
import { useCardInfo } from './CardInfoContext';

// Neutral tokens avoid Metro resolving this Android twin back to itself.
export * from './cardTokens';

/** Android card surface, with the same content and bottom actions as iOS. */
export function CardShell({
  icon,
  eyebrow,
  trailing,
  action,
  spacing = 20,
  children,
}: {
  icon: string | React.ReactElement;
  eyebrow: string;
  trailing?: string;
  action: CardAction;
  spacing?: number;
  children: React.ReactNode;
}) {
  const colors = useCardColors();
  const tile = useDeckCardLayout();
  const info = useCardInfo();
  const busy = !!(action.pending || action.busy);
  const actionLabel = busy ? (action.pendingLabel ?? 'Opening…') : action.label;
  return (
    <View
      style={[
        styles.card,
        { gap: tile ? Math.min(spacing, 12) : spacing, backgroundColor: colors.background },
        tile && { padding: 16, paddingBottom: 16 },
      ]}>
      <View style={styles.eyebrowRow}>
        {typeof icon === 'string' ? <SfIcon name={icon} size={13} color={colors.muted} /> : icon}
        <Text style={[styles.eyebrow, { color: colors.muted }]} numberOfLines={1}>
          {eyebrow.toUpperCase()}
        </Text>
        <View style={styles.spacer} />
        {trailing ? (
          <Text style={[styles.trailing, { color: colors.faint }]} numberOfLines={1}>
            {trailing}
          </Text>
        ) : null}
      </View>
      <View style={styles.content}>{children}</View>
      <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', gap: 8 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          accessibilityState={{ disabled: !!action.pending, busy }}
          disabled={action.pending}
          onPress={action.onPress}
          style={({ pressed }) => [
            styles.action,
            tile && { paddingHorizontal: 12 },
            { backgroundColor: colors.foreground },
            pressed && styles.pressed,
          ]}>
          <Text
            style={[styles.actionText, { color: colors.background }, tile && { fontSize: 13 }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}>
            {actionLabel}
          </Text>
          {busy ? (
            <ActivityIndicator
              size="small"
              color={colors.background}
              style={{ width: 16, height: 16 }}
            />
          ) : (
            <SfIcon name="arrow.up.right" size={15} color={colors.background} />
          )}
        </Pressable>
        <View style={{ flex: 1 }} />
        {info ? (
          <Pressable
            onPress={info}
            accessibilityRole="button"
            accessibilityLabel={`About ${eyebrow}`}
            style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
            <Info size={20} color={colors.muted} strokeWidth={2} />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    borderRadius: CARD_RADIUS,
    padding: CARD_PADDING,
    paddingBottom: CARD_BOTTOM_PADDING,
    gap: 20,
    alignItems: 'flex-start',
  },
  content: { flex: 1, alignSelf: 'stretch', minHeight: 0 },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: 7, alignSelf: 'stretch' },
  eyebrow: { fontSize: 12, fontFamily: FONTS.semibold, flexShrink: 1 },
  spacer: { flex: 1 },
  trailing: { fontSize: 12, fontFamily: FONTS.regular, flexShrink: 1 },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    maxWidth: '100%',
    borderRadius: 30,
    minHeight: 48,
    flexShrink: 1,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  actionText: { fontFamily: FONTS.semibold, fontSize: 15, flexShrink: 1 },
  pressed: { opacity: 0.75 },
});
