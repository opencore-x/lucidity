import * as React from 'react';
import { View, Text, Pressable, ActivityIndicator } from 'react-native';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { ANDROID_ACCENT, SURFACES } from '@/lib/androidTheme';
import { COLORS } from '@/lib/theme';
import { streamingTurnOf, promptFor, canSteerQueued, useQueuedSteering } from './lucidChatShared';

/** Pending messages only; the ongoing response stays in the transcript. */
export function QueueStrip({
  messages,
  scheme,
  onDrop,
  onSteer,
}: {
  messages: AskMessage[];
  scheme: 'dark' | 'light';
  onDrop?: (lucidId: string) => void;
  onSteer?: (lucidId: string) => Promise<void>;
}) {
  const [open, setOpen] = React.useState(true);
  const { pendingId, send } = useQueuedSteering(onSteer);
  const queued = messages.filter((m) => m.role === 'lucid' && m.state === 'queued');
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
        marginBottom: 12,
        overflow: 'hidden',
        backgroundColor: SURFACES[scheme].cardRaised,
      }}>
      <Pressable
        onPress={() => setOpen((value) => !value)}
        testID="queue-toggle"
        accessibilityRole="button"
        accessibilityLabel={`${queued.length} queued messages`}
        accessibilityState={{ expanded: open }}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: 44,
          paddingHorizontal: 14,
        }}>
        <Text style={{ flex: 1, fontSize: 13, fontWeight: '500', color: muted }}>
          {queued.length === 1 ? '1 queued' : `${queued.length} queued`}
        </Text>
        <SfIcon name={open ? 'chevron.down' : 'chevron.up'} size={12} color={muted} />
      </Pressable>
      {open ? (
        <View style={{ paddingLeft: 14, paddingRight: 6, paddingBottom: 8, gap: 4 }}>
          {queued.map((message) => {
            const textOnly = canSteerQueued(messages, message.id);
            const canSend = !!running && !running.observed && textOnly && pendingId === null;
            return (
              <View key={message.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Text
                  numberOfLines={2}
                  style={{ flex: 1, fontSize: 14, color: COLORS[scheme].foreground }}>
                  {promptFor(messages, message.id)}
                </Text>
                {onSteer ? (
                  <Pressable
                    onPress={() => void send(message.id)}
                    disabled={!canSend}
                    testID={`queue-send-${message.id}`}
                    accessibilityRole="button"
                    accessibilityLabel="Send to current turn"
                    accessibilityHint={
                      textOnly
                        ? 'Send this message into the current response now'
                        : 'Messages with photos wait for their own turn'
                    }
                    accessibilityState={{ disabled: !canSend, busy: pendingId === message.id }}
                    style={actionStyle}>
                    {pendingId === message.id ? (
                      <ActivityIndicator size="small" color={accent} />
                    ) : (
                      <SfIcon name="arrow.up" size={20} color={canSend ? accent : muted} />
                    )}
                  </Pressable>
                ) : null}
                {onDrop ? (
                  <Pressable
                    onPress={() => onDrop(message.id)}
                    disabled={pendingId === message.id}
                    testID={`queue-remove-${message.id}`}
                    accessibilityRole="button"
                    accessibilityLabel="Remove queued message"
                    accessibilityState={{ disabled: pendingId === message.id }}
                    style={actionStyle}>
                    <SfIcon name="xmark" size={14} color={muted} />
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
