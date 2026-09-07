import * as React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { COLORS } from '@/lib/theme';
import type { JournalSegmentWithObservations, JournalObservation } from '@lucidity/shared';

const MUTED = '#8E8E93';
const DESTRUCTIVE = '#FF453A';

/** Collapsed height. Enough to recognise a capture without letting one drive fill the screen. */
const COLLAPSED_LINES = 4;

/**
 * Below this, an observation is a guess the extractor wasn't sure of. Showing those beside
 * the words makes the list look confidently wrong, which is the fastest way to stop someone
 * trusting the review queue. They still exist, and #370 can ask about them explicitly.
 */
const MIN_SHOWN_CONFIDENCE = 0.5;

const KIND_ICON: Record<JournalObservation['kind'], string> = {
  activity: '↗',
  mention: '@',
  commitment: '□',
  fact: '·',
};

function timeOf(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function describe(o: JournalObservation): string {
  const quantity = o.value !== null && o.unit ? ` — ${o.value} ${o.unit}` : '';
  return `${KIND_ICON[o.kind] ?? '·'}  ${o.label}${quantity}`;
}

/**
 * Android twin of one capture in a day.
 *
 * Tap reads — it expands to the full transcript and collapses again. Long press is where
 * destructive actions live.
 *
 * It was the other way round at first: a tap raised a delete confirmation. That's backwards
 * for something you mostly want to *re-read*, and it puts a destructive action on the
 * lightest possible gesture — you'd tap to see what you said and get asked whether to
 * throw it away.
 *
 * What the extractor read out of the capture sits underneath it, and only when expanded. A
 * day should read as the things you said, not as a machine's annotations of them; you open a
 * capture to check the reading against the words, which is the whole reason the offsets are
 * stored.
 *
 * iOS puts those actions in a native `ContextMenu`, which has no Android counterpart, so the
 * long press raises a Material bottom sheet instead. Same two actions in the same order, and
 * the gesture that opens it is unchanged. The row is content only: the shim's `Section`
 * already draws the card and insets every child.
 */
export function SegmentRow({
  segment,
  scheme,
  onDelete,
  onCorrect,
}: {
  segment: JournalSegmentWithObservations;
  scheme: 'light' | 'dark';
  onDelete: (segment: JournalSegmentWithObservations) => void;
  onCorrect?: (segment: JournalSegmentWithObservations) => void;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);
  const dark = scheme === 'dark';
  const fg = COLORS[scheme].foreground;

  // The correction when someone has fixed it, otherwise the raw words. Same rule as the
  // server and the extractor — the three have to agree or a quote lands on the wrong span.
  const words = segment.correctedTranscript ?? segment.transcript;

  const shown = (segment.observations ?? []).filter((o) => o.confidence >= MIN_SHOWN_CONFIDENCE);

  return (
    <>
      <Pressable
        onPress={() => setExpanded((e) => !e)}
        onLongPress={() => setMenuOpen(true)}
        delayLongPress={300}
        android_ripple={{ color: dark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.08)' }}
        style={styles.row}>
        <View style={styles.header}>
          <Text style={styles.meta}>{timeOf(segment.capturedAt)}</Text>
          {segment.correctedTranscript ? (
            // Says the words on screen aren't verbatim any more. Without it a corrected
            // capture is indistinguishable from one Whisper got right, and the raw record
            // becomes invisible rather than merely secondary.
            <Text style={styles.meta}>edited</Text>
          ) : null}
        </View>
        {/* Named on both branches — an undefined colour renders flat black in RN, which
            disappears against a dark background. */}
        <Text style={[styles.words, { color: fg }]} numberOfLines={expanded ? undefined : COLLAPSED_LINES}>
          {words}
        </Text>
        {expanded && shown.length > 0 ? (
          <View style={styles.observations}>
            {shown.map((o) => (
              <Text key={o.id} numberOfLines={1} style={styles.observation}>
                {describe(o)}
              </Text>
            ))}
          </View>
        ) : null}
      </Pressable>

      <ActionSheet
        open={menuOpen}
        scheme={scheme}
        onClose={() => setMenuOpen(false)}
        actions={[
          ...(onCorrect
            ? [{ key: 'correct', label: 'Fix the words', icon: 'pencil', run: () => onCorrect(segment) }]
            : []),
          { key: 'delete', label: 'Delete', icon: 'trash', destructive: true, run: () => onDelete(segment) },
        ]}
      />
    </>
  );
}

type SheetAction = {
  key: string;
  label: string;
  icon: string;
  destructive?: boolean;
  run: () => void;
};

/** The Material answer to a long-press context menu: a sheet off the bottom edge. Closes
 *  before it runs the action, so a delete doesn't animate out under a sheet that is still up. */
function ActionSheet({
  open,
  scheme,
  onClose,
  actions,
}: {
  open: boolean;
  scheme: 'light' | 'dark';
  onClose: () => void;
  actions: SheetAction[];
}) {
  const dark = scheme === 'dark';
  const surface = dark ? '#2B2930' : '#FFFFFF';
  const grabber = dark ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.30)';
  const fg = COLORS[scheme].foreground;

  return (
    <Modal visible={open} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.scrim} onPress={onClose}>
        <View style={[styles.sheet, { backgroundColor: surface }]}>
          <View style={[styles.grabber, { backgroundColor: grabber }]} />
          {actions.map((a) => (
            <Pressable
              key={a.key}
              android_ripple={{ color: dark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.08)' }}
              onPress={() => {
                onClose();
                a.run();
              }}
              style={styles.sheetRow}>
              <SfIcon name={a.icon} size={20} color={a.destructive ? DESTRUCTIVE : fg} />
              <Text style={[styles.sheetLabel, { color: a.destructive ? DESTRUCTIVE : fg }]}>
                {a.label}
              </Text>
            </Pressable>
          ))}
        </View>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  row: { alignSelf: 'stretch', gap: 4, paddingVertical: 2 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  meta: { fontSize: 12, color: MUTED },
  words: { fontSize: 16, lineHeight: 22 },
  observations: { gap: 2, paddingTop: 4 },
  observation: { fontSize: 13, color: MUTED },
  scrim: { flex: 1, backgroundColor: '#00000088', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingTop: 10, paddingBottom: 28 },
  grabber: { alignSelf: 'center', width: 32, height: 4, borderRadius: 2, marginBottom: 8 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 22, paddingVertical: 15 },
  sheetLabel: { fontSize: 16 },
});
