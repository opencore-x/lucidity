import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { FONTS } from '@/lib/fonts';
import {
  CARD_BG,
  CARD_RADIUS,
  CARD_FG,
  CARD_FG_MUTED,
  CARD_FG_FAINT,
  CARD_PADDING,
  CARD_BOTTOM_PADDING,
  type CardAction,
} from './cardTokens';

// Re-exported because cards import CARD_FG and friends from this module, and on Android this
// file IS the module. They come from the neutral `cardTokens`, NOT from './CardShell': Metro
// resolves the platform extension first, so that specifier would resolve back to this file and
// recurse until the stack blows.
export * from './cardTokens';

/**
 * Android twin of the Deck card surface.
 *
 * Same charcoal in both colour schemes as the iOS one, for the same reason: the card is the
 * one loud object on the Dashboard, and keeping it fixed means no card has to be scheme-aware.
 * Content is always light-on-dark.
 *
 * The constants are re-exported rather than redefined. Cards import CARD_FG and friends from
 * this module, and on Android this file is the module, so they have to be here; taking them
 * from the iOS file keeps one definition and stops the two surfaces drifting apart.
 */

export function CardShell({
  icon,
  eyebrow,
  trailing,
  action,
  spacing = 20,
  bottomPadding = CARD_BOTTOM_PADDING,
  children,
}: {
  icon: string;
  eyebrow: string;
  trailing?: string;
  action: CardAction;
  spacing?: number;
  bottomPadding?: number;
  children: React.ReactNode;
}) {
  return (
    <View style={[styles.card, { gap: spacing, paddingBottom: bottomPadding }]}>
      <View style={styles.eyebrowRow}>
        <SfIcon name={icon} size={13} color={CARD_FG_MUTED} />
        <Text style={styles.eyebrow} numberOfLines={1}>
          {eyebrow.toUpperCase()}
        </Text>
        <View style={styles.spacer} />
        {trailing ? (
          <Text style={styles.trailing} numberOfLines={1}>
            {trailing}
          </Text>
        ) : null}
      </View>
      {children}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={action.pending ? (action.pendingLabel ?? 'Opening task') : action.label}
        accessibilityState={{ disabled: !!action.pending, busy: !!action.pending }}
        disabled={action.pending}
        onPress={action.onPress}
        style={({ pressed }) => [styles.action, pressed && styles.pressed]}>
        <Text
          style={styles.actionText}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}>
          {action.pending ? (action.pendingLabel ?? 'Opening…') : action.label}
        </Text>
        <SfIcon name="arrow.up.right" size={15} color={CARD_BG} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    backgroundColor: CARD_BG,
    borderRadius: CARD_RADIUS,
    padding: CARD_PADDING,
    paddingBottom: CARD_BOTTOM_PADDING,
    gap: 20,
    alignItems: 'flex-start',
  },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: 7, alignSelf: 'stretch' },
  eyebrow: { color: CARD_FG_MUTED, fontSize: 12, fontFamily: FONTS.semibold, flexShrink: 1 },
  spacer: { flex: 1 },
  trailing: { color: CARD_FG_FAINT, fontSize: 12, fontFamily: FONTS.regular, flexShrink: 1 },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    maxWidth: '100%',
    backgroundColor: CARD_FG,
    borderRadius: 30,
    minHeight: 48,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  actionText: { color: CARD_BG, fontFamily: FONTS.semibold, fontSize: 15, flexShrink: 1 },
  pressed: { opacity: 0.75 },
});
