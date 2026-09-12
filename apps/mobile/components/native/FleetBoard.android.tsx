import * as React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import type { WorkerLane } from '@/hooks/useFleet';
import { SURFACES } from '@/lib/androidTheme';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { FleetPile } from '@/components/native/FleetPile';
import { useCodeColumn } from '@/components/native/lucidChatShared';

const MIN_SLOTS = 4; // pad the pile with grey "ready" slots up to this many

/**
 * Android twin of the Squad board.
 *
 * The iOS board is two worlds stitched together: SwiftUI for the lead row and the empty-state
 * card, React Native + SVG for the tapered pile, joined by an `<RNHostView>`. That seam is the
 * single most expensive thing about the file. A modifier array in `ChatSurface` that changed
 * LENGTH silently killed every `RNHostView` under it and left the board rendering its glass card
 * over an empty pile, with no error anywhere (see the CLAUDE.md entry). None of that exists here.
 * `FleetPile` is already plain React Native and SVG, so on Android the whole board is one RN tree
 * and the pile is just a child. No host, no seam, nothing to survive a rebuild.
 *
 * The other substitution is the glass: the empty-state card is a Material `surfaceContainer`
 * tonal fill instead of `glassEffect`. Tonal rather than an elevation shadow because this card
 * sits inside a scrolling transcript over the page ground, and a drop shadow on a card that
 * scrolls under a transparent header reads as grime rather than as height.
 */
/** What the Lead did with your last message, and the one tap that overrules it. */
export interface LeadNote {
  /** 'thinking' while the Lead is still deciding — the message is already yours, not lost. */
  state: 'thinking' | 'done';
  /** The line the board shows: "New worker · Add CSV export", "Sent to Reports", or the answer. */
  text: string;
  /** Lucid's reply, when the message was a question about the fleet rather than work. */
  answer?: string;
  /** The correction, e.g. "Put on Reports" / "Make it a new worker". Absent → nothing to undo. */
  correction?: { label: string; onPress: () => void };
}

/**
 * The lead row's glyph. 13 rather than the iOS 11 because a lucide icon is a stroked square drawn
 * to the box you give it, where an SF Symbol carries its own optical padding inside the point
 * size, so matching the number draws visibly smaller than the symbol it replaces. Same reasoning
 * (and the same +2) as the visibility chip in `OrgChips.android.tsx`.
 */
const LEAD_GLYPH = 13;
const LEAD_GAP = 8;

export function FleetBoard({
  workers,
  onSelect,
  onDelete,
  scheme,
  repoLabel,
  lead,
  onSwitchSolo,
}: {
  workers: Record<string, WorkerLane>;
  onSelect: (workerId: string) => void;
  /** Long-press a card to delete that worker, without drilling into it first. */
  onDelete?: (workerId: string) => void;
  scheme: 'light' | 'dark';
  repoLabel: string;
  lead?: LeadNote | null;
  /** Leave Fleet for Solo from the empty board — the mirror of the note the Solo transcript shows
   *  (#353). Absent when the Mac never offered the choice. */
  onSwitchSolo?: () => void;
}) {
  const surface = SURFACES[scheme];
  const lanes = Object.values(workers);
  const ghosts = Math.max(0, MIN_SLOTS - lanes.length);

  // The pile draws an SVG silhouette, so it needs a real number rather than a flex rule. Measuring
  // survives anything that changes ChatSurface's inset without touching this file, and whatever
  // the Android shim's own padding turns out to be. iOS cannot do this — its pile hangs inside an
  // `RNHostView matchContents`, which sizes to its content — so it computes the column from
  // `useCodeColumn` instead, and that is what seeds the first frame here too, before layout has an
  // answer.
  const { content: columnWidth } = useCodeColumn();
  const [pileWidth, setPileWidth] = React.useState(columnWidth);
  const onPileLayout = React.useCallback((e: LayoutChangeEvent) => {
    const w = Math.round(e.nativeEvent.layout.width);
    // The wrapper stretches to the column, so its width never depends on the pile's, so this
    // cannot feed back. The guard is only to skip the redundant renders.
    if (w > 0) setPileWidth((prev) => (prev === w ? prev : w));
  }, []);

  return (
    <View style={styles.board}>
      {lead ? <LeadRow lead={lead} scheme={scheme} /> : null}
      {lanes.length === 0 && !lead ? (
        // Two lines, not a wall of onboarding copy.
        <View style={[styles.emptyCard, { backgroundColor: surface.card }]}>
          <Text style={[styles.emptyTitle, { color: surface.foreground }]}>
            Put a squad on {repoLabel}
          </Text>
          <View style={styles.emptyRow}>
            <Text numberOfLines={1} style={[styles.emptyBody, { color: surface.muted }]}>
              Each task becomes its own worker — branch &amp; PR.
            </Text>
            <View style={styles.spacer} />
            {onSwitchSolo ? (
              <Pressable
                onPress={onSwitchSolo}
                accessibilityRole="button"
                accessibilityLabel="Switch to Solo"
                android_ripple={{ color: rippleOn(scheme) }}
                hitSlop={12}
                style={styles.soloLink}>
                <Text style={[styles.soloText, { color: surface.accent }]}>Solo →</Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
      <View onLayout={onPileLayout}>
        <FleetPile
          workers={lanes}
          ghosts={ghosts}
          width={pileWidth}
          scheme={scheme}
          onSelect={onSelect}
          onDelete={onDelete}
        />
      </View>
    </View>
  );
}

/**
 * Where your last message went, and how to overrule it. The routing is eager — the work has
 * already started by the time you read this — so the correction has to be one tap and has to
 * really undo (the wrongly-spawned worker is stopped and removed, not left running).
 */
function LeadRow({ lead, scheme }: { lead: LeadNote; scheme: 'light' | 'dark' }) {
  const surface = SURFACES[scheme];
  return (
    <View style={styles.lead}>
      <View style={styles.leadLine}>
        <SfIcon
          name={lead.state === 'thinking' ? 'ellipsis' : 'arrow.turn.down.right'}
          size={LEAD_GLYPH}
          color={surface.muted}
        />
        <Text numberOfLines={1} style={[styles.leadText, { color: surface.muted }]}>
          {lead.text}
        </Text>
        <View style={styles.spacer} />
        {lead.correction ? (
          <Pressable
            onPress={lead.correction.onPress}
            accessibilityRole="button"
            android_ripple={{ color: rippleOn(scheme) }}
            hitSlop={12}
            style={styles.soloLink}>
            <Text numberOfLines={1} style={[styles.correction, { color: surface.accent }]}>
              {lead.correction.label}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {lead.answer ? (
        // Hung off the glyph so the answer lines up under the note rather than under the icon.
        // Derived from the two constants above for the same reason iOS hardcodes 19 next to an
        // 11pt image and an 8pt spacing: the number is only ever those two added up.
        <Text
          style={[styles.answer, { color: surface.foreground, marginLeft: LEAD_GLYPH + LEAD_GAP }]}>
          {lead.answer}
        </Text>
      ) : null}
    </View>
  );
}

/** A text link has no container to mask a ripple to, so it takes the neutral overlay both
 *  Material text buttons and this app's other twins use. */
function rippleOn(scheme: 'light' | 'dark') {
  return scheme === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.10)';
}

const styles = StyleSheet.create({
  /** iOS: VStack spacing 12, padding top 2 / bottom 8, stretched to the column. */
  board: { gap: 12, paddingTop: 2, paddingBottom: 8 },
  emptyCard: { paddingHorizontal: 16, paddingVertical: 13, borderRadius: 20, gap: 4 },
  emptyTitle: { fontSize: 15, fontWeight: '600' },
  emptyRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  emptyBody: { fontSize: 13, flexShrink: 1 },
  /** SwiftUI's `Spacer` in a row: takes whatever the shrinkable text left behind, down to zero. */
  spacer: { flex: 1 },
  /** Real padding, because a bare 13pt word is a 30pt-tall target at best. Pulled back out on the
   *  trailing edge so the link still reads as flush with the card's 16pt inset. */
  soloLink: { paddingHorizontal: 8, paddingVertical: 6, marginRight: -8, borderRadius: 10 },
  soloText: { fontSize: 13, fontWeight: '600' },
  lead: { gap: 6, paddingHorizontal: 6, paddingBottom: 2 },
  leadLine: { flexDirection: 'row', alignItems: 'center', gap: LEAD_GAP },
  leadText: { fontSize: 12, flexShrink: 1 },
  correction: { fontSize: 12, fontWeight: '600' },
  answer: { fontSize: 14 },
});
