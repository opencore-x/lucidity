import * as React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { CARD_BG, CARD_RADIUS, CARD_FG_MUTED, CARD_FG_FAINT } from './CardShell';

// Re-exported rather than redefined. Cards import CARD_FG and friends from this module, and
// on Android this file IS the module, so they have to be reachable here; taking them from the
// iOS file keeps one definition and stops the two surfaces drifting apart.
export { CARD_BG, CARD_RADIUS, CARD_FG, CARD_FG_MUTED, CARD_FG_FAINT } from './CardShell';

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
  children,
}: {
  icon: string;
  eyebrow: string;
  trailing?: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.card}>
      <View style={styles.eyebrowRow}>
        <SfIcon name={icon} size={13} color={CARD_FG_MUTED} />
        <Text style={styles.eyebrow}>{eyebrow.toUpperCase()}</Text>
        <View style={styles.spacer} />
        {trailing ? <Text style={styles.trailing}>{trailing}</Text> : null}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flex: 1,
    backgroundColor: CARD_BG,
    borderRadius: CARD_RADIUS,
    padding: 22,
    gap: 14,
    alignItems: 'flex-start',
  },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: 7, alignSelf: 'stretch' },
  eyebrow: { color: CARD_FG_MUTED, fontSize: 12, fontWeight: '600' },
  spacer: { flex: 1 },
  trailing: { color: CARD_FG_FAINT, fontSize: 12 },
});
