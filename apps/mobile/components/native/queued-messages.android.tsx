import { AgentIdentity } from './AgentIdentity';
import * as React from 'react';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import { MenuView, type MenuAction } from '@expo/ui/community/menu';
import { ArrowUp, Pencil, Trash2 } from '@/components/TaskSheet/taskSheetIcons.android';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { useVisibleQueue } from '@/hooks/useVisibleQueue';
import { queueSummary, queuedDraftRestricted, showQueuedSend } from '@/lib/chat-transcript';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { ANDROID_ACCENT, SURFACES } from '@/lib/androidTheme';
import { COLORS } from '@/lib/theme';
import { separateTurnLabel } from '@lucidity/shared';
import { streamingTurnOf, promptFor, attachmentCountFor, canSteerQueued, useQueuedActions } from './lucidChatShared';

/** Pending messages only; the ongoing response stays in the transcript. */
export function QueueStrip({
  messages,
  scheme,
  onDrop,
  onEdit,
  onSteer,
  onRetry,
  onResume,
}: {
  messages: AskMessage[];
  scheme: 'dark' | 'light';
  onDrop?: (lucidId: string) => Promise<void>;
  onEdit?: (lucidId: string) => Promise<void>;
  onSteer?: (lucidId: string) => Promise<void>;
  /** Try a message saved on this phone again. */
  onRetry?: (lucidId: string) => Promise<void>;
  onResume?: (lucidId: string) => Promise<void>;
}) {
  const [open, setOpen] = React.useState(true);
  const { pending, run } = useQueuedActions({ edit: onEdit, remove: onDrop, send: onSteer, retry: onRetry, resume: onResume });
  const queued = useVisibleQueue(messages);
  const { title, reason, resumeId } = queueSummary(queued);
  const running = streamingTurnOf(messages);
  const accent = ANDROID_ACCENT[scheme];
  const muted = scheme === 'dark' ? '#B6B6BE' : '#5F6368';
  React.useEffect(() => {
    if (!queued.length) setOpen(true);
  }, [queued.length]);
  if (!queued.length) return null;

  const actionStyle = {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  } as const;
  return (
    <View
      style={{
        alignSelf: 'stretch',
        borderRadius: 18,
        // Both surfaces stretch to the same parent width.
        marginBottom: 6,
        overflow: 'hidden',
        backgroundColor: SURFACES[scheme].cardRaised,
      }}>
      <Pressable
        onPress={() => setOpen((value) => !value)}
        testID="queue-toggle"
        accessibilityRole="button"
        accessibilityLabel={`${title} messages`}
        accessibilityState={{ expanded: open }}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: 44,
          paddingHorizontal: 14,
        }}>
        <Text style={{ flex: 1, fontSize: 13, fontWeight: '500', color: muted }}>{title}</Text>
        <SfIcon name={open ? 'chevron.down' : 'chevron.up'} size={12} color={muted} />
      </Pressable>
      {reason ? (
        <Text testID="queue-reason" style={{ fontSize: 12, color: muted, paddingHorizontal: 14, paddingBottom: 4 }}>
          {reason}
        </Text>
      ) : null}
      {resumeId && onResume ? (
        <Pressable
          onPress={() => void run('resume', resumeId)}
          disabled={pending !== null}
          testID="queue-resume"
          accessibilityRole="button"
          accessibilityLabel="Resume queue"
          accessibilityState={{ disabled: pending !== null, busy: pending?.action === 'resume' }}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 48, paddingHorizontal: 14 }}>
          {pending?.action === 'resume'
            ? <ActivityIndicator size="small" color={accent} />
            : <SfIcon name="play.fill" size={14} color={accent} />}
          <Text style={{ fontSize: 14, fontWeight: '500', color: accent }}>Resume queue</Text>
        </Pressable>
      ) : null}
      {open ? (
        <View style={{ paddingLeft: 14, paddingRight: 6, paddingBottom: 4, gap: 2 }}>
          {queued.map((message, index) => {
            const canSend = !!running && !running.observed && canSteerQueued(messages, message.id) && pending === null;
            const sending = message.state === 'sending';
            const busy = pending?.id === message.id || sending;
            const attachments = attachmentCountFor(messages, message.id);
            const attachmentLabel = `${attachments} ${attachments === 1 ? 'attachment' : 'attachments'}`;
            const canChange = pending === null && message.state === 'queued';
            const actions: MenuAction[] = [
              ...(onEdit && !queuedDraftRestricted(messages, message.id)
                ? [
                    {
                      id: 'edit',
                      title: 'Edit',
                      image: Pencil,
                      attributes: { disabled: !canChange },
                    },
                  ]
                : []),
              ...(onRetry && message.outbox?.failed
                ? [{ id: 'retry', title: 'Try again', attributes: { disabled: pending !== null } }]
                : []),
              ...(onSteer && showQueuedSend(message)
                ? [
                    {
                      id: 'send',
                      title: 'Send to current turn',
                      image: ArrowUp,
                      attributes: { disabled: !canSend },
                    },
                  ]
                : []),
              ...(onDrop
                ? [
                    {
                      id: 'remove',
                      title: 'Delete',
                      image: Trash2,
                      attributes: { disabled: !canChange, destructive: true },
                    },
                  ]
                : []),
            ];
            return (
              <View key={message.id} style={message.agentHandoff ? { padding: 6, borderWidth: 1, borderColor: '#C7A33E', borderRadius: 10 } : undefined}>
                {index > 0 ? (
                  <View
                    style={{
                      height: 0.5,
                      marginVertical: 4,
                      backgroundColor: COLORS[scheme].border,
                    }}
                  />
                ) : null}
                {message.agentHandoff ? <AgentIdentity handoff={message.agentHandoff} requestId={message.requestId} /> : null}
                <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 0 }}>
                  <View style={{ flex: 1, gap: 3 }}>
                    {attachments > 0 ? (
                      <View accessible accessibilityLabel={attachmentLabel} testID={`queue-attachments-${message.id}`}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        <SfIcon name="paperclip" size={13} color={muted} />
                        <Text style={{ fontSize: 12, color: muted }}>{attachmentLabel}</Text>
                      </View>
                    ) : null}
                    <Text
                      numberOfLines={2}
                      style={{ fontSize: 14, color: COLORS[scheme].foreground }}>
                      {promptFor(messages, message.id)}
                    </Text>
                    {message.separateTurn ? (
                      <Text style={{ fontSize: 12, color: muted }}>{separateTurnLabel(message.separateTurn)}</Text>
                    ) : null}
                    {message.blockedBy ? (
                      <Text style={{ fontSize: 12, color: muted }}>
                        Held for review of the interrupted turn
                      </Text>
                    ) : null}
                    {message.jobWait && !message.outbox ? (
                      <Text style={{ fontSize: 12, color: muted }}>{message.jobWait}</Text>
                    ) : null}
                    {message.outbox ? (
                      <Text testID={`queue-status-${message.id}`} numberOfLines={3}
                        style={{ fontSize: 12, color: message.outbox.failed ? '#D93025' : muted }}>
                        {message.outbox.unconfirmed ? `${message.note} · It may already have arrived` : message.note}
                      </Text>
                    ) : null}
                  </View>
                  {actions.length ? (
                    <MenuView
                      actions={actions}
                      testID={`queue-actions-${message.id}`}
                      onPressAction={({ nativeEvent: { event } }) => {
                        if (event === 'send' && canSend) void run('send', message.id);
                        if (event === 'retry') void run('retry', message.id);
                        if (canChange && (event === 'remove' || (event === 'edit' && !queuedDraftRestricted(messages, message.id))))
                          void run(event, message.id);
                      }}>
                      <View
                        accessible
                        accessibilityRole="button"
                        accessibilityLabel={sending ? 'Sending' : 'Queued message actions'}
                        accessibilityState={{ busy }}
                        style={actionStyle}>
                        {busy ? (
                          <ActivityIndicator size="small" color={accent} />
                        ) : (
                          <View style={{ transform: [{ rotate: '90deg' }] }}>
                            <SfIcon name="ellipsis" size={18} color={muted} />
                          </View>
                        )}
                      </View>
                    </MenuView>
                  ) : (
                    <View style={actionStyle} accessible={sending} accessibilityLabel={sending ? 'Sending' : undefined}>
                      {sending ? <ActivityIndicator size="small" color={accent} /> : null}
                    </View>
                  )}
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
