import * as React from 'react';
import { StyleSheet, View } from 'react-native';
import { ChevronsUpDown } from 'lucide-react-native';
import { useEnvStore } from '@/stores/envStore';
import { type TabDestination } from '@/hooks/useTabSlots';
import GlassMaterial from './GlassMaterial';
import { LucidMark } from './LucidMark';
import {
  COLORS,
  ICON_PADDING,
  ICON_SIZE,
  ICON_STROKE_WIDTH,
  LUCID_BUTTON_SIZE,
  PILL_BORDER_RADIUS,
  PILL_HEIGHT,
  TAB_BAR_GAP,
} from './theme';
import { computeSlotGeometry, useBarMetrics } from './barGeometry';

/**
 * An inert copy of the tab bar, for the editor to show what an arrangement actually looks like.
 *
 * Deliberately not the real `LucidTabBar`: that one is driven by the tab navigator's state and
 * can't exist outside it, and it carries gestures, a menu panel and a full-screen dismiss backdrop
 * — none of which belong in a settings list. What it shares is the parts that decide how the bar
 * *reads*: the same glass, the same icons at the same size, and the same `computeSlotGeometry`, so
 * the slots space here exactly as they will on the bar.
 *
 * It draws no background of its own, and its row draws none either — the bar floats on the screen
 * exactly as it does in the app. Note the consequence: the glass is built from white alphas over a
 * blur (see COLORS) and only reads against something dark, so in light mode this washes out. That
 * is faithful rather than broken — the real bar is dark-only today for the same reason, and making
 * it scheme-aware is part of the re-skin, not of this preview.
 */
export function TabBarPreview({
  destinations,
  width,
}: {
  destinations: readonly TabDestination[];
  width: number;
}) {
  // Mirrors the real bar's rule rather than always drawing the capsule: someone with voice off
  // has that space on their bar, and a preview that shows a control they don't have would be
  // quietly wrong about how much room the slots get.
  const voiceMode = useEnvStore((s) => s.voiceMode);

  // Laid out at the bar's true size and then scaled to fit the card, so every proportion — slot
  // width, icon size, the gap to the capsule — stays exactly what it will be on the device.
  // Measuring at preview size instead would silently redesign the thing being previewed.
  // The real bar's live measurements, so the preview keeps matching it through a rotation or a
  // Split View resize rather than previewing the width the app happened to launch at.
  const { totalWidth, pillWidth } = useBarMetrics();
  const scale = width > 0 ? Math.min(1, width / totalWidth) : 1;

  const slotKeys = React.useMemo(() => [...destinations.map((d) => d.key), null], [destinations]);
  const { tabZoneWidth, triggerReservedWidth } = React.useMemo(
    () => computeSlotGeometry(slotKeys, pillWidth),
    [slotKeys, pillWidth]
  );

  return (
    // Both dimensions are explicit because `transform: scale` is paint, not layout — the bar below
    // still measures a full `totalWidth` × PILL_HEIGHT, so without this the card would size itself
    // to the unscaled bar and overflow its row. `overflow: hidden` clips what the scale pulls in.
    <View style={[styles.card, { width, height: PILL_HEIGHT * scale + CARD_V_PADDING * 2 }]}>
      <View style={styles.stage}>
        <View style={[styles.bar, { width: totalWidth, transform: [{ scale }] }]}>
          <GlassMaterial
            borderRadius={PILL_BORDER_RADIUS}
            style={[styles.pill, { width: pillWidth }]}>
            <View style={styles.iconsRow}>
              {destinations.map((d) => {
                const Icon = d.icon;
                return (
                  <View key={d.key} style={[styles.slot, { width: tabZoneWidth }]}>
                    <Icon
                      size={ICON_SIZE}
                      color={COLORS.iconDefault}
                      strokeWidth={ICON_STROKE_WIDTH}
                    />
                  </View>
                );
              })}
              {/* The chevron takes a slot of its own, so it belongs in the preview — without it
                  the bar looks like it fits one more destination than it does. */}
              <View style={[styles.slot, { width: triggerReservedWidth }]}>
                <ChevronsUpDown
                  size={ICON_SIZE}
                  color={COLORS.textSecondary}
                  strokeWidth={ICON_STROKE_WIDTH}
                />
              </View>
            </View>
          </GlassMaterial>
          {voiceMode ? (
            <GlassMaterial borderRadius={LUCID_BUTTON_SIZE / 2} style={styles.lucid}>
              <View style={styles.lucidInner}>
                <LucidMark
                  size={ICON_SIZE}
                  color={COLORS.iconDefault}
                  strokeWidth={ICON_STROKE_WIDTH}
                />
              </View>
            </GlassMaterial>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const CARD_V_PADDING = 14;

const styles = StyleSheet.create({
  // No fill and no radius — just a clipping box. `overflow: hidden` is still load-bearing: the bar
  // inside measures a full `totalWidth` and is only scaled down in paint, so without the clip it
  // would spill past the card's bounds.
  card: {
    overflow: 'hidden',
    justifyContent: 'center',
  },
  stage: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Full-size and centred in the stage, then scaled about its own centre — which is why the stage
  // needs no offset correction.
  bar: {
    height: PILL_HEIGHT,
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  pill: {
    height: PILL_HEIGHT,
    marginRight: TAB_BAR_GAP,
  },
  iconsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: PILL_HEIGHT,
    paddingHorizontal: ICON_PADDING,
  },
  slot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  lucid: {
    width: LUCID_BUTTON_SIZE,
    height: LUCID_BUTTON_SIZE,
  },
  lucidInner: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
