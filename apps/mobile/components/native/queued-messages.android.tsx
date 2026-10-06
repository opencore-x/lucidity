import * as React from 'react';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { useVisibleQueue } from '@/hooks/useVisibleQueue';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { ANDROID_ACCENT, SURFACES } from '@/lib/androidTheme';
import { COLORS } from '@/lib/theme';
import { streamingTurnOf, promptFor, canSteerQueued, useQueuedActions } from './lucidChatShared';

/** Pending messages only; the ongoing response stays in the transcript. */
export function QueueStrip({
  messages,
  scheme,
  onDrop,
  onEdit,
  onSteer,
}: {
  messages: AskMessage[];
  scheme: 'dark' | 'light';
  onDrop?: (lucidId: string) => Promise<void>;
  onEdit?: (lucidId: string) => Promise<void>;
  onSteer?: (lucidId: string) => Promise<void>;
}) {
  const [open, setOpen] = React.useState(true);
  const { pending, run } = useQueuedActions({ edit: onEdit, remove: onDrop, send: onSteer });
  const queued = useVisibleQueue(messages);
  const title = `${queued.length} ${queued.some((m) => m.state === 'sending') ? 'pending' : 'queued'}`;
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
      {open ? (
        <View style={{ paddingLeft: 14, paddingRight: 6, paddingBottom: 4, gap: 2 }}>
          {queued.map((message) => {
            const textOnly = canSteerQueued(messages, message.id);
            const canSend = !!running && !running.observed && textOnly && pending === null;
            return (
              <View key={message.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 0 }}>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text
                    numberOfLines={2}
                    style={{ fontSize: 14, color: COLORS[scheme].foreground }}>
                    {promptFor(messages, message.id)}
                  </Text>
                  {message.blockedBy ? <Text style={{ fontSize: 12, color: muted }}>Held for review of the interrupted turn</Text> : null}
                  {message.state === 'sending' ? (
                    <Text style={{ fontSize: 12, color: muted }}>Sending…</Text>
                  ) : null}
                </View>
                {onEdit ? (
                  <Pressable
                    onPress={() => void run('edit', message.id)}
                    disabled={pending !== null || message.state !== 'queued'}
                    testID={`queue-edit-${message.id}`}
                    accessibilityRole="button"
                    accessibilityLabel="Edit queued message"
                    accessibilityState={{
                      disabled: pending !== null || message.state !== 'queued',
                    }}
                    style={actionStyle}>
                    {pending?.id === message.id && pending.action === 'edit' ? (
                      <ActivityIndicator size="small" color={accent} />
                    ) : (
                      <SfIcon name="pencil" size={18} color={muted} />
                    )}
                  </Pressable>
                ) : null}
                {onDrop ? (
                  <Pressable
                    onPress={() => void run('remove', message.id)}
                    disabled={pending !== null || message.state !== 'queued'}
                    testID={`queue-remove-${message.id}`}
                    accessibilityRole="button"
                    accessibilityLabel="Delete queued message"
                    accessibilityState={{
                      disabled: pending !== null || message.state !== 'queued',
                    }}
                    style={actionStyle}>
                    {pending?.id === message.id && pending.action === 'remove' ? (
                      <ActivityIndicator size="small" color={accent} />
                    ) : (
                      <SfIcon name="trash" size={18} color={muted} />
                    )}
                  </Pressable>
                ) : null}
                {onSteer ? (
                  <Pressable
                    onPress={() => void run('send', message.id)}
                    disabled={!canSend}
                    testID={`queue-send-${message.id}`}
                    accessibilityRole="button"
                    accessibilityLabel="Send to current turn"
                    accessibilityHint={
                      message.state === 'sending'
                        ? 'Waiting for the computer to receive this message'
                        : textOnly
                          ? 'Send this message into the current response now'
                          : 'Messages with photos wait for their own turn'
                    }
                    accessibilityState={{
                      disabled: !canSend,
                      busy:
                        (pending?.id === message.id && pending.action === 'send') ||
                        message.state === 'sending',
                    }}
                    style={actionStyle}>
                    {(pending?.id === message.id && pending.action === 'send') ||
                    message.state === 'sending' ? (
                      <ActivityIndicator size="small" color={accent} />
                    ) : (
                      <SfIcon name="arrow.up" size={18} color={canSend ? accent : muted} />
                    )}
                  </Pressable>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
