import * as React from 'react';
import { ContextMenu, Button, VStack, Text as UIText } from '@expo/ui/swift-ui';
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
import type { JournalSegment } from '@lucidity/shared';

const MUTED = '#8E8E93';

/** Collapsed height. Enough to recognise a capture without letting one drive fill the screen. */
const COLLAPSED_LINES = 4;

function timeOf(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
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
 */
export function SegmentRow({
  segment,
  scheme,
  onDelete,
}: {
  segment: JournalSegment;
  scheme: 'light' | 'dark';
  onDelete: (segment: JournalSegment) => void;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const fg = COLORS[scheme].foreground;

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
          <UIText modifiers={[foregroundStyle(MUTED), font({ size: 12 })]}>
            {timeOf(segment.capturedAt)}
          </UIText>
          {/* Named on both branches — an undefined colour renders flat black in RN, which
              disappears against a dark background. */}
          <UIText
            modifiers={[
              foregroundStyle(fg),
              font({ size: 16 }),
              ...(expanded ? [] : [lineLimit(COLLAPSED_LINES)]),
            ]}>
            {segment.transcript}
          </UIText>
        </VStack>
      </ContextMenu.Trigger>
      <ContextMenu.Items>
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
