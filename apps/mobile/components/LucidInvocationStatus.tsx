import { Pressable, Text, View } from 'react-native';
import type { LucidInvocation } from '@lucidity/shared';
import { useLucidInvocation } from '@/hooks/useLucidInvocation';
import { COLORS } from '@/lib/theme';

export interface LucidInvocationStatusProps {
  run: LucidInvocation;
  rowId: string;
  onOpen: (id: string) => void;
  scheme: 'light' | 'dark';
  author: string;
}

/** RN surface for DM bubbles and the focused task discussion. */
export function LucidInvocationStatus(props: LucidInvocationStatusProps) {
  const state = useLucidInvocation(props.run, props.rowId);
  const color = COLORS[props.scheme].foreground;
  const action = (label: string, onPress: () => void, disabled = false) => (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 8 }}
    >
      <Text style={{ color, fontSize: 15, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
  if (!state.visible) return null;
  return (
    <View style={{ gap: 4, paddingTop: 8 }}>
      {state.detail ? (
        <Text
          style={{ color, fontSize: 14 }}
        >{`Lucid · for ${props.author}\n${state.detail}`}</Text>
      ) : null}
      {state.error ? (
        <Text accessibilityRole="alert" style={{ color, fontSize: 14 }}>
          {state.error}
        </Text>
      ) : null}
      {state.canStop
        ? action(
            state.stopping ? 'Stopping…' : 'Stop Lucid',
            state.onStop,
            state.stopping,
          )
        : null}
      {state.canOpenPrivate ? action('View private reply', state.onPrivateReply) : null}
      {state.canFollowup ? action('Private follow-up', state.onFollowup) : null}
      {state.canRoute
        ? action('Repository and worktree', state.onRouting)
        : null}
      {state.link
        ? action(state.link.label, () => props.onOpen(state.link!.id))
        : null}
    </View>
  );
}
