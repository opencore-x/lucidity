import * as React from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import type { MessageWithAuthor } from '@lucidity/shared';
import { tasksApi } from '@/api/tasks';
import { useSheetStore } from '@/stores/sheetStore';
import { COLORS } from '@/lib/theme';

export function TaskAssignmentNotice({
  message,
  scheme,
}: {
  message: MessageWithAuthor;
  scheme: 'light' | 'dark';
}) {
  const openSheet = useSheetStore((s) => s.openSheet);
  const opening = React.useRef(false);
  const [busy, setBusy] = React.useState(false);
  const colors = COLORS[scheme];

  const openTask = async () => {
    if (!message.taskId || opening.current) return;
    opening.current = true;
    setBusy(true);
    try {
      openSheet(await tasksApi.get(message.taskId), undefined, message.commentId ?? undefined);
    } catch {
      Alert.alert(
        'Could not open task',
        'The task may be unavailable, or your connection may be offline. Please try again.',
      );
    } finally {
      opening.current = false;
      setBusy(false);
    }
  };

  return (
    <View
      style={{
        alignSelf: 'center',
        maxWidth: '90%',
        marginHorizontal: 12,
        marginVertical: 10,
        paddingHorizontal: 16,
        paddingTop: 14,
        paddingBottom: 4,
        borderRadius: 16,
        backgroundColor:
          scheme === 'dark'
            ? 'rgba(120,120,128,0.36)'
            : 'rgba(120,120,128,0.12)',
      }}
    >
      <Text
        style={{ color: colors.mutedForeground, fontSize: 13, marginBottom: 6 }}
      >
        {message.commentId ? 'Mentioned in a comment' : 'Task assigned'}
      </Text>
      <Text style={{ color: colors.foreground, fontSize: 16 }}>
        {message.content}
      </Text>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Open ${message.commentId ? 'comment' : 'task'}. ${message.content}`}
        accessibilityState={{ busy, disabled: busy }}
        disabled={busy}
        onPress={() => {
          void openTask();
        }}
        style={{ minHeight: 44, justifyContent: 'center' }}
      >
        <Text
          style={{
            color: colors.foreground,
            fontSize: 15,
            fontWeight: '600',
            textDecorationLine: 'underline',
          }}
        >
          {busy ? 'Opening…' : message.commentId ? 'Open comment' : 'Open task'}
        </Text>
      </Pressable>
    </View>
  );
}
