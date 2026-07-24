import * as React from 'react';
import { VStack, HStack, Image, Spacer, Text as UIText } from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  foregroundStyle,
  font,
  glassEffect,
  contentShape,
  onTapGesture,
  shapes,
  lineLimit,
} from '@/lib/ui/modifiers';
import type { WorkerStatus } from '@lucidity/shared';
import type { WorkerLane } from '@/hooks/useFleet';
import { COLORS } from '@/lib/theme';
import { ACCENT, MUTED } from '@/components/native/lucidChat';

const STATUS_COLOR: Record<WorkerStatus, string> = {
  queued: '#9ca3af',
  working: '#0a84ff',
  review: '#f59e0b',
  merged: '#22c55e',
  blocked: '#ef4444',
  failed: '#ef4444',
};

/** The board groups worker lanes under these headers, active first, delivered last. */
const STATUS_GROUPS: { key: string; label: string; statuses: WorkerStatus[] }[] = [
  { key: 'working', label: 'WORKING', statuses: ['working'] },
  { key: 'review', label: 'REVIEW', statuses: ['review'] },
  { key: 'ready', label: 'READY', statuses: ['queued'] },
  { key: 'blocked', label: 'NEEDS YOU', statuses: ['blocked', 'failed'] },
  { key: 'done', label: 'DELIVERED', statuses: ['merged'] },
];

const ADDED = '#30D158';
const REMOVED = '#FF453A';

/**
 * The Fleet "radar" board — the main content of the worktree Code screen. Authored in @expo/ui
 * SwiftUI (NOT React Native) so it renders inside ChatSurface's Host as `transcriptOverride`,
 * keeping the Code chrome (nav, session-menu fabs, composer) wrapped around it — no separate modal.
 * Workers are grouped by status; tapping a card drills into that worker's own chat. When empty it
 * teaches the Fleet model: each task you send becomes its own worker on its own branch + PR.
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
  scheme,
  repoLabel,
  lead,
  onSwitchSolo,
}: {
  workers: Record<string, WorkerLane>;
  onSelect: (workerId: string) => void;
  scheme: 'light' | 'dark';
  repoLabel: string;
  lead?: LeadNote | null;
  /** Leave Fleet for Solo from the empty board — the mirror of the note the Solo transcript shows
   *  (#353). Absent when the Mac never offered the choice. */
  onSwitchSolo?: () => void;
}) {
  const fg = COLORS[scheme].foreground;
  const lanes = Object.values(workers);

  if (lanes.length === 0 && !lead) {
    return (
      <VStack
        spacing={10}
        alignment="leading"
        modifiers={[frame({ maxWidth: Infinity }), padding({ top: 28, horizontal: 6 })]}>
        <UIText modifiers={[foregroundStyle(fg), font({ size: 17, weight: 'semibold' })]}>
          Fleet · fan out work on {repoLabel}
        </UIText>
        <UIText modifiers={[foregroundStyle(MUTED), font({ size: 14 })]}>
          Every task you send here starts its own worker — its own branch, its own pull request,
          tracked on this board. Send a few to run them in parallel. Your checkout stays untouched.
        </UIText>
        {/* Names the other mode, so Fleet doesn't read as the only way Lucid can work. */}
        {onSwitchSolo ? (
          <UIText
            modifiers={[
              foregroundStyle(ACCENT),
              font({ size: 14 }),
              padding({ top: 2 }),
              contentShape(shapes.rectangle()),
              onTapGesture(onSwitchSolo),
            ]}>
            Switch to Solo — Lucid edits your checkout instead
          </UIText>
        ) : null}
      </VStack>
    );
  }

  return (
    <VStack
      spacing={8}
      alignment="leading"
      modifiers={[frame({ maxWidth: Infinity }), padding({ top: 12, bottom: 8 })]}>
      {lead ? <LeadRow lead={lead} fg={fg} /> : null}
      {STATUS_GROUPS.map((g) => {
        const groupLanes = lanes.filter((w) => g.statuses.includes(w.status));
        if (groupLanes.length === 0) return null;
        return (
          <VStack
            key={g.key}
            spacing={8}
            alignment="leading"
            modifiers={[frame({ maxWidth: Infinity }), padding({ top: 6 })]}>
            <UIText
              modifiers={[
                foregroundStyle(MUTED),
                font({ size: 11, weight: 'bold' }),
                padding({ leading: 6 }),
              ]}>
              {g.label} · {groupLanes.length}
            </UIText>
            {groupLanes.map((w) => (
              <WorkerCard key={w.workerId} lane={w} fg={fg} onPress={() => onSelect(w.workerId)} />
            ))}
          </VStack>
        );
      })}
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

function WorkerCard({ lane, fg, onPress }: { lane: WorkerLane; fg: string; onPress: () => void }) {
  const stat = lane.diffStat;
  const subtitle =
    lane.detail ??
    (lane.status === 'review' && !lane.diff && !lane.diffStat
      ? 'Scoped only — open it and say “go ahead”'
      : lane.status === 'merged'
        ? 'Delivered'
        : ' ');
  return (
    <VStack
      spacing={4}
      alignment="leading"
      modifiers={[
        frame({ maxWidth: Infinity }),
        padding({ horizontal: 12, vertical: 10 }),
        glassEffect({
          glass: { variant: 'regular', interactive: true },
          shape: 'roundedRectangle',
          cornerRadius: 14,
        }),
        contentShape(shapes.rectangle()),
        onTapGesture(onPress),
      ]}>
      <HStack spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
        <Image systemName="circle.fill" size={9} color={STATUS_COLOR[lane.status]} />
        <UIText
          modifiers={[foregroundStyle(fg), font({ size: 15, weight: 'semibold' }), lineLimit(1)]}>
          {lane.title}
        </UIText>
        <Spacer />
        {lane.prUrl ? (
          <UIText modifiers={[foregroundStyle(ACCENT), font({ size: 12, weight: 'semibold' })]}>
            PR ↗
          </UIText>
        ) : lane.prError ? (
          <UIText modifiers={[foregroundStyle(MUTED), font({ size: 11 })]}>PR failed</UIText>
        ) : (
          <Image systemName="chevron.right" size={12} color={MUTED} />
        )}
      </HStack>
      <HStack spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
        <UIText modifiers={[foregroundStyle(MUTED), font({ size: 12 }), lineLimit(2)]}>
          {subtitle}
        </UIText>
        <Spacer />
        {stat ? (
          <HStack spacing={4}>
            <UIText modifiers={[foregroundStyle(ADDED), font({ size: 12 })]}>+{stat.added}</UIText>
            <UIText modifiers={[foregroundStyle(REMOVED), font({ size: 12 })]}>−{stat.removed}</UIText>
          </HStack>
        ) : null}
      </HStack>
    </VStack>
  );
}
