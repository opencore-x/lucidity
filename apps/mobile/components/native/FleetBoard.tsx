import * as React from 'react';
import { VStack, HStack, Image, Spacer, Text as UIText, RNHostView } from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  foregroundStyle,
  font,
  contentShape,
  onTapGesture,
  shapes,
  lineLimit,
  glassEffect,
} from '@/lib/ui/modifiers';
import type { WorkerLane } from '@/hooks/useFleet';
import { COLORS } from '@/lib/theme';
import { ACCENT, MUTED } from '@/components/native/lucidChat';
import { useCodeColumn } from '@/components/native/lucidChatShared';
import { FleetPile } from '@/components/native/FleetPile';

const MIN_SLOTS = 4; // pad the pile with grey "ready" slots up to this many

/**
 * The Squad board — the main content of the worktree Code screen. The lead row and empty hint are
 * @expo/ui SwiftUI (crisp native text, themed) so they sit naturally in ChatSurface's Host; the
 * stacked worker cards are React Native + SVG (a real tapered pile that SwiftUI can't draw), hosted
 * through `<RNHostView>`. Tapping a card drills into that worker's chat, long-pressing one opens
 * its menu; the composer below is the always-available dispatcher channel.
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
  const fg = COLORS[scheme].foreground;
  const lanes = Object.values(workers);
  const ghosts = Math.max(0, MIN_SLOTS - lanes.length);
  // The pile draws an SVG silhouette, so it needs a real number rather than a flex rule, and it
  // cannot measure the column it sits in: `RNHostView matchContents` sizes the host to the RN
  // content, so a width read back from layout would be the pile's own. So ask ChatSurface's own
  // hook what the column comes to. This used to be `useWindowDimensions().width - 32`, which knew
  // about the 16pt inset and nothing else — on an iPad it ignored both the centring gutter and the
  // rail's leading inset and drew every card several hundred points past the column's right edge.
  const { content: pileWidth } = useCodeColumn();

  return (
    <VStack
      spacing={12}
      alignment="leading"
      modifiers={[frame({ maxWidth: Infinity }), padding({ top: 2, bottom: 8 })]}>
      {lead ? <LeadRow lead={lead} fg={fg} /> : null}
      {lanes.length === 0 && !lead ? (
        // A compact liquid-glass card — two lines, not a wall of onboarding copy.
        <VStack
          spacing={4}
          alignment="leading"
          modifiers={[
            frame({ maxWidth: Infinity }),
            padding({ horizontal: 16, vertical: 13 }),
            glassEffect({ glass: { variant: 'regular' }, shape: 'roundedRectangle', cornerRadius: 20 }),
          ]}>
          <UIText modifiers={[foregroundStyle(fg), font({ size: 15, weight: 'semibold' })]}>
            Put a squad on {repoLabel}
          </UIText>
          <HStack spacing={6} modifiers={[frame({ maxWidth: Infinity })]}>
            <UIText modifiers={[foregroundStyle(MUTED), font({ size: 13 }), lineLimit(1)]}>
              Each task becomes its own worker — branch &amp; PR.
            </UIText>
            <Spacer />
            {onSwitchSolo ? (
              <UIText
                modifiers={[
                  foregroundStyle(ACCENT),
                  font({ size: 13, weight: 'semibold' }),
                  contentShape(shapes.rectangle()),
                  onTapGesture(onSwitchSolo),
                ]}>
                Solo →
              </UIText>
            ) : null}
          </HStack>
        </VStack>
      ) : null}
      <RNHostView matchContents>
        <FleetPile
          workers={lanes}
          ghosts={ghosts}
          width={pileWidth}
          scheme={scheme}
          onSelect={onSelect}
          onDelete={onDelete}
        />
      </RNHostView>
    </VStack>
  );
}

/**
 * Where your last message went, and how to overrule it. The routing is eager — the work has
 * already started by the time you read this — so the correction has to be one tap and has to
 * really undo (the wrongly-spawned worker is stopped and removed, not left running).
 */
function LeadRow({ lead, fg }: { lead: LeadNote; fg: string }) {
  return (
    <VStack
      spacing={6}
      alignment="leading"
      modifiers={[frame({ maxWidth: Infinity }), padding({ horizontal: 6, bottom: 2 })]}>
      <HStack spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
        <Image
          systemName={lead.state === 'thinking' ? 'ellipsis' : 'arrow.turn.down.right'}
          size={11}
          color={MUTED}
        />
        <UIText modifiers={[foregroundStyle(MUTED), font({ size: 12 }), lineLimit(1)]}>
          {lead.text}
        </UIText>
        <Spacer />
        {lead.correction ? (
          <UIText
            modifiers={[
              foregroundStyle(ACCENT),
              font({ size: 12, weight: 'semibold' }),
              lineLimit(1),
              contentShape(shapes.rectangle()),
              onTapGesture(lead.correction.onPress),
            ]}>
            {lead.correction.label}
          </UIText>
        ) : null}
      </HStack>
      {lead.answer ? (
        <UIText modifiers={[foregroundStyle(fg), font({ size: 14 }), padding({ leading: 19 })]}>
          {lead.answer}
        </UIText>
      ) : null}
    </VStack>
  );
}
