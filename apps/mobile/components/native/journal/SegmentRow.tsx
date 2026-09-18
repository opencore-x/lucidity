import * as React from 'react';
import { ContextMenu, Button, HStack, VStack, Text as UIText } from '@expo/ui/swift-ui';
import {
  foregroundStyle,
  font,
  padding,
  lineLimit,
  contentShape,
  shapes,
  onTapGesture,
} from '@/lib/ui/modifiers';
import { COLORS } from '@/lib/theme';
import type { JournalSegmentWithObservations, JournalObservation } from '@lucidity/shared';

const MUTED = '#8E8E93';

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
 * One capture in a day.
 *
 * Tap reads — it expands to the full transcript and collapses again. Long press is where
 * destructive actions live, in a native context menu.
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
  const fg = COLORS[scheme].foreground;

  // The correction when someone has fixed it, otherwise the raw words. Same rule as the
  // server and the extractor — the three have to agree or a quote lands on the wrong span.
  const words = segment.correctedTranscript ?? segment.transcript;

  const shown = (segment.observations ?? []).filter((o) => o.confidence >= MIN_SHOWN_CONFIDENCE);

  return (
    <ContextMenu>
      <ContextMenu.Trigger>
        <VStack
          alignment="leading"
          spacing={4}
          modifiers={[
            // Without this the row is only live where the glyphs actually draw, which leaves
            // most of a short capture's row dead to both tap and long press.
            contentShape(shapes.rectangle()),
            padding({ vertical: 2 }),
            onTapGesture(() => setExpanded((e) => !e)),
          ]}>
          <HStack spacing={6}>
            <UIText modifiers={[foregroundStyle(MUTED), font({ size: 12 })]}>
              {timeOf(segment.capturedAt)}
            </UIText>
            {segment.correctedTranscript ? (
              // Says the words on screen aren't verbatim any more. Without it a corrected
              // capture is indistinguishable from one Whisper got right, and the raw record
              // becomes invisible rather than merely secondary.
              <UIText modifiers={[foregroundStyle(MUTED), font({ size: 12 })]}>edited</UIText>
            ) : null}
          </HStack>
          {segment.conflicts?.length ? (
            <Button onPress={() => onCorrect?.(segment)} label="Two edits need review" />
          ) : null}
          {/* Named on both branches — an undefined colour renders flat black in RN, which
              disappears against a dark background. */}
          <UIText
            modifiers={[
              foregroundStyle(fg),
              font({ size: 16 }),
              ...(expanded ? [] : [lineLimit(COLLAPSED_LINES)]),
            ]}>
            {words}
          </UIText>
          {expanded && shown.length > 0 ? (
            <VStack alignment="leading" spacing={2} modifiers={[padding({ top: 4 })]}>
              {shown.map((o) => (
                <UIText
                  key={o.id}
                  modifiers={[foregroundStyle(MUTED), font({ size: 13 }), lineLimit(1)]}>
                  {describe(o)}
                </UIText>
              ))}
            </VStack>
          ) : null}
        </VStack>
      </ContextMenu.Trigger>
      <ContextMenu.Items>
        {onCorrect ? (
          <Button label="Fix the words" systemImage="pencil" onPress={() => onCorrect(segment)} />
        ) : null}
        <Button
          label="Delete"
          systemImage="trash"
          role="destructive"
          onPress={() => onDelete(segment)}
        />
      </ContextMenu.Items>
    </ContextMenu>
  );
}
