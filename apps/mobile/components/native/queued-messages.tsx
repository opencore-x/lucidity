import { AgentIdentity } from './AgentIdentity';
import * as React from 'react';
import {
  VStack,
  HStack,
  Button,
  Image,
  Text,
  ProgressView,
  Spacer,
  Menu,
  Divider,
  ScrollView,
} from '@expo/ui/swift-ui';
import {
  frame,
  strokeBorder,
  padding,
  glassEffect,
  shapes,
  contentShape,
  buttonStyle,
  font,
  foregroundStyle,
  lineLimit,
  disabled,
  accessibilityLabel,
  accessibilityElement,
  accessibilityIdentifier,
  accessibilityHint,
  accessibilityValue,
  rotationEffect,
  onGeometryChange,
} from '@/lib/ui/modifiers';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { useVisibleQueue } from '@/hooks/useVisibleQueue';
import { queueSummary, queuedDraftRestricted, showQueuedSend } from '@/lib/chat-transcript';
import { separateTurnLabel } from '@lucidity/shared';
import { streamingTurnOf, promptFor, attachmentCountFor, canSteerQueued, useQueuedActions } from './lucidChatShared';

/** Pending messages only. The current run already has its place in the transcript. */
export function QueueStrip({
  messages,
  scheme,
  onDrop,
  onEdit,
  onSteer,
  onRetry,
  onResume,
  maxHeight = 180,
}: {
  messages: AskMessage[];
  scheme: 'dark' | 'light';
  onDrop?: (lucidId: string) => Promise<void>;
  onEdit?: (lucidId: string) => Promise<void>;
  onSteer?: (lucidId: string) => Promise<void>;
  /** Try a message saved on this phone again. */
  onRetry?: (lucidId: string) => Promise<void>;
  onResume?: (lucidId: string) => Promise<void>;
  /** Keep the queue scrollable within the space left above the composer/keyboard. */
  maxHeight?: number;
}) {
  const [open, setOpen] = React.useState(true);
  const [contentHeight, setContentHeight] = React.useState(maxHeight);
  const { pending, run } = useQueuedActions({ edit: onEdit, remove: onDrop, send: onSteer, retry: onRetry, resume: onResume });
  const queued = useVisibleQueue(messages);
  const { title, reason, resumeId } = queueSummary(queued);
  const running = streamingTurnOf(messages);
  const muted = scheme === 'dark' ? '#AEAEB2' : '#48484A';
  React.useEffect(() => {
    if (!queued.length) setOpen(true);
  }, [queued.length]);
  if (!queued.length) return null;

  return (
    <VStack
      spacing={0}
      modifiers={[
        frame({ maxWidth: Infinity }),
        glassEffect({ glass: { variant: 'regular' }, shape: 'roundedRectangle', cornerRadius: 18 }),
        // Match the composer's outer inset and leave a clear gap between the two surfaces.
        padding({ horizontal: 8, bottom: 6 }),
      ]}>
      <Button
        onPress={() => setOpen((value) => !value)}
        modifiers={[
          buttonStyle('plain'),
          accessibilityLabel(`${title} messages`),
          accessibilityValue(open ? 'Expanded' : 'Collapsed'),
          accessibilityIdentifier('queue-toggle'),
        ]}>
        <HStack
          spacing={8}
          modifiers={[
            frame({ maxWidth: Infinity, minHeight: 44 }),
            padding({ horizontal: 14 }),
            contentShape(shapes.rectangle()),
          ]}>
          <Text modifiers={[font({ size: 13, weight: 'medium' }), foregroundStyle(muted)]}>
            {title}
          </Text>
          <Spacer />
          <Image systemName={open ? 'chevron.down' : 'chevron.up'} size={12} color={muted} />
        </HStack>
      </Button>
      {reason ? (
        <Text modifiers={[font({ size: 12 }), foregroundStyle(muted), frame({ maxWidth: Infinity, alignment: 'leading' }),
          padding({ horizontal: 14, bottom: 4 }), accessibilityIdentifier('queue-reason')]}>
          {reason}
        </Text>
      ) : null}
      {resumeId && onResume ? (
        <Button
          onPress={() => void run('resume', resumeId)}
          modifiers={[
            buttonStyle('plain'),
            disabled(pending !== null),
            accessibilityLabel('Resume queue'),
            accessibilityIdentifier('queue-resume'),
          ]}>
          <HStack spacing={6} modifiers={[
            frame({ maxWidth: Infinity, minHeight: 44, alignment: 'leading' }),
            padding({ horizontal: 14 }),
            contentShape(shapes.rectangle()),
          ]}>
            {pending?.action === 'resume' ? <ProgressView /> : <Image systemName="play.fill" size={12} />}
            <Text modifiers={[font({ size: 14, weight: 'medium' })]}>Resume queue</Text>
          </HStack>
        </Button>
      ) : null}
      {open ? (
        <ScrollView modifiers={[frame({ height: Math.min(contentHeight, maxHeight) })]}>
        <VStack spacing={2} modifiers={[
          padding({ leading: 14, trailing: 6, bottom: 4 }),
          onGeometryChange(({ height }) => {
            if (height > 0) setContentHeight(previous => Math.abs(previous - height) > 1 ? height : previous);
          }),
        ]}>
          {queued.map((message, index) => {
            const canSend = !!running && !running.observed && canSteerQueued(messages, message.id) && pending === null;
            const sending = message.state === 'sending';
            const busy = pending?.id === message.id || sending;
            const attachments = attachmentCountFor(messages, message.id);
            const attachmentLabel = `${attachments} ${attachments === 1 ? 'attachment' : 'attachments'}`;
            return (
              <VStack key={message.id} spacing={4} modifiers={message.agentHandoff ? [padding({ all: 6 }), strokeBorder({ color: '#C7A33E', shape: 'roundedRectangle', cornerRadius: 10, style: { lineWidth: 1 } })] : []}>
                {index > 0 ? <Divider /> : null}
                {message.agentHandoff ? <AgentIdentity handoff={message.agentHandoff} requestId={message.requestId} /> : null}
                <HStack spacing={0} modifiers={[frame({ maxWidth: Infinity, minHeight: 44 })]}>
                  <VStack
                    alignment="leading"
                    spacing={3}
                    modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
                    {attachments > 0 ? (
                      <HStack spacing={4} modifiers={[
                        accessibilityElement('combine'),
                        accessibilityLabel(attachmentLabel),
                        accessibilityIdentifier(`queue-attachments-${message.id}`),
                      ]}>
                        <Image systemName="paperclip" size={13} color={muted} />
                        <Text modifiers={[font({ size: 12 }), foregroundStyle(muted)]}>{attachmentLabel}</Text>
                      </HStack>
                    ) : null}
                    <Text modifiers={[font({ size: 14 }), lineLimit(2)]}>
                      {promptFor(messages, message.id)}
                    </Text>
                    {message.separateTurn ? (
                      <Text modifiers={[font({ size: 12 }), foregroundStyle(muted)]}>{separateTurnLabel(message.separateTurn)}</Text>
                    ) : null}
                    {message.blockedBy ? (
                      <Text modifiers={[font({ size: 12 }), foregroundStyle(muted)]}>
                        Held for review of the interrupted turn
                      </Text>
                    ) : null}
                    {message.jobWait && !message.outbox ? (
                      <Text modifiers={[font({ size: 12 }), foregroundStyle(muted)]}>{message.jobWait}</Text>
                    ) : null}
                    {message.outbox ? (
                      <Text modifiers={[font({ size: 12 }), lineLimit(3), foregroundStyle(message.outbox.failed ? '#FF453A' : muted),
                        accessibilityIdentifier(`queue-status-${message.id}`)]}>
                        {message.outbox.unconfirmed ? `${message.note} · It may already have arrived` : message.note}
                      </Text>
                    ) : null}
                  </VStack>
                  {onEdit || onDrop || onSteer ? (
                    <Menu
                      modifiers={[
                        buttonStyle('plain'),
                        accessibilityIdentifier(`queue-actions-${message.id}`),
                        accessibilityLabel(sending ? 'Sending' : 'Queued message actions'),
                      ]}
                      label={
                        <HStack
                          modifiers={[
                            frame({ width: 44, height: 44 }),
                            contentShape(shapes.rectangle()),
                          ]}>
                          {busy ? (
                            <ProgressView />
                          ) : (
                            <Image
                              systemName="ellipsis"
                              size={18}
                              color={muted}
                              modifiers={[rotationEffect(90)]}
                            />
                          )}
                        </HStack>
                      }>
                      {onEdit && !queuedDraftRestricted(messages, message.id) ? (
                        <Button
                          label="Edit"
                          systemImage="pencil"
                          onPress={() => void run('edit', message.id)}
                          modifiers={[
                            disabled(pending !== null || message.state !== 'queued'),
                            accessibilityIdentifier(`queue-edit-${message.id}`),
                          ]}
                        />
                      ) : null}
                      {onRetry && message.outbox?.failed ? (
                        <Button
                          label="Try again"
                          systemImage="arrow.clockwise"
                          onPress={() => void run('retry', message.id)}
                          modifiers={[disabled(pending !== null), accessibilityIdentifier(`queue-retry-${message.id}`)]}
                        />
                      ) : null}
                      {onSteer && showQueuedSend(message) ? (
                        <Button
                          label="Send to current turn"
                          systemImage="arrow.up"
                          onPress={() => void run('send', message.id)}
                          modifiers={[
                            disabled(!canSend),
                            accessibilityIdentifier(`queue-send-${message.id}`),
                            accessibilityHint(
                              message.blockedBy
                                ? 'Review the interrupted turn before continuing'
                                : message.state === 'sending'
                                  ? 'Waiting for the computer to receive this message'
                                  : 'Send this message into the current response now'
                            ),
                          ]}
                        />
                      ) : null}
                      {onDrop ? (
                        <Button
                          label="Delete"
                          systemImage="trash"
                          role="destructive"
                          onPress={() => void run('remove', message.id)}
                          modifiers={[
                            disabled(pending !== null || message.state !== 'queued'),
                            accessibilityIdentifier(`queue-remove-${message.id}`),
                          ]}
                        />
                      ) : null}
                    </Menu>
                  ) : (
                    <HStack modifiers={[frame({ width: 44, height: 44 }), accessibilityLabel(sending ? 'Sending' : '')]}>
                      {sending ? <ProgressView /> : null}
                    </HStack>
                  )}
                </HStack>
              </VStack>
            );
          })}
        </VStack>
        </ScrollView>
      ) : null}
    </VStack>
  );
}
