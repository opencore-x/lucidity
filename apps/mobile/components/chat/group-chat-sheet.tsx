import * as React from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { GROUP_CHAT_LIMIT, type GroupConversationSummary } from '@lucidity/shared';
import { conversationsApi } from '@/api/social';
import { useConnections } from '@/hooks/useConnections';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { newMessageId } from '@/hooks/useConversations';

export function GroupChatSheet({ group, onClose, onOpen, onLeave }: {
  group?: GroupConversationSummary;
  onClose: () => void;
  onOpen: (id: string) => void;
  onLeave?: () => void;
}) {
  const [panel, setPanel] = React.useState<'members' | 'pick' | 'leave'>(group ? 'members' : 'pick');
  const [chosen, setChosen] = React.useState<string[]>([]);
  const [title, setTitle] = React.useState('');
  const [problem, setProblem] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [creationId] = React.useState(newMessageId);
  const locked = React.useRef(false);
  const cache = useQueryClient();
  const connections = useConnections();
  const { colorScheme } = useColorScheme();
  const colors = COLORS[colorScheme];
  const available = connections.data?.filter(row => !group?.members.some(member => member.id === row.user.id));
  const limit = GROUP_CHAT_LIMIT - (group?.members.length ?? 1);
  const heading = panel === 'leave' ? 'Leave group?' : panel === 'members' ? 'Group members' : group ? 'Add people' : 'New group chat';
  const action = (label: string, onPress: () => void, disabled = false, primary = false) =>
    <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={[styles.button, primary && { backgroundColor: '#1677e8' }, disabled && styles.disabled]}>
      <Text style={[styles.action, { color: primary ? '#fff' : colors.foreground }]}>{label}</Text>
    </Pressable>;

  async function submit() {
    if (locked.current) return;
    locked.current = true; setBusy(true); setProblem('');
    try {
      if (group && panel === 'leave') {
        await conversationsApi.leaveGroup(group.id);
        cache.setQueryData<import('@lucidity/shared').HumanConversationSummary[]>(['conversations'], current =>
          current?.filter(row => row.id !== group.id));
        cache.removeQueries({ queryKey: ['conversations', group.id] });
        await cache.invalidateQueries({ queryKey: ['conversations'], exact: true });
        onLeave?.();
      } else if (group) {
        await conversationsApi.addMembers(group.id, chosen);
        await cache.invalidateQueries({ queryKey: ['conversations'], exact: true });
        setChosen([]); setPanel('members');
      } else {
        const saved = await conversationsApi.createGroup({ id: creationId, title: title.trim(), memberIds: chosen });
        await cache.invalidateQueries({ queryKey: ['conversations'], exact: true });
        onOpen(saved.id);
      }
    } catch (error) { setProblem(error instanceof Error ? error.message : 'Could not update the group. Try again.'); }
    finally { locked.current = false; setBusy(false); }
  }

  return <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { if (!busy) onClose(); }}>
    <SafeAreaView style={[styles.sheet, { backgroundColor: colors.background }]}>
      <View style={styles.header}>
        <Text accessibilityRole="header" style={[styles.heading, { color: colors.foreground }]}>{heading}</Text>
        {action('Close', onClose, busy)}
      </View>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        {problem ? <Text accessibilityRole="alert" style={styles.error}>{problem}</Text> : null}
        {panel === 'members' && group && <>
          <Text style={[styles.section, { color: colors.foreground }]}>{group.title} · {group.members.length} people</Text>
          {group.members.map(person => <View key={person.id} style={[styles.row, { borderColor: colors.mutedForeground + '35' }]}>
            <View style={styles.person}><Text style={[styles.name, { color: colors.foreground }]}>{person.name}</Text>
              {person.handle ? <Text style={{ color: colors.mutedForeground }}>@{person.handle}</Text> : null}</View>
          </View>)}
        </>}
        {panel === 'leave' && <Text style={[styles.section, { color: colors.foreground }]}>You’ll stop receiving messages from {group?.title}.</Text>}
        {panel === 'pick' && <>
          {!group && <>
            <Text style={[styles.section, { color: colors.foreground }]}>Group name (optional)</Text>
            <TextInput accessibilityLabel="Group name" value={title} maxLength={120} editable={!busy} onChangeText={setTitle}
              placeholder="Use the members’ names" placeholderTextColor={colors.mutedForeground}
              style={[styles.input, { color: colors.foreground, borderColor: colors.mutedForeground + '55' }]} />
          </>}
          <Text style={{ color: colors.mutedForeground }}>{group ? 'New members only see messages sent after they join.' : 'Choose at least two connections.'}</Text>
          {connections.isLoading ? <ActivityIndicator /> : null}
          {connections.isError ? action('Retry contacts', () => void connections.refetch()) : null}
          {available?.length === 0 ? <Text style={{ color: colors.mutedForeground }}>No connections to add.</Text> : null}
          {available?.map(({ user }) => {
            const checked = chosen.includes(user.id);
            const disabled = busy || (!checked && chosen.length >= limit);
            return <Pressable key={user.id} accessibilityRole="checkbox" accessibilityState={{ checked, disabled }} disabled={disabled}
              onPress={() => setChosen(current => checked ? current.filter(id => id !== user.id) : [...current, user.id])}
              style={[styles.row, { borderColor: colors.mutedForeground + '35' }]}>
              <View style={styles.person}><Text style={[styles.name, { color: colors.foreground }]}>{user.name}</Text>
                {user.handle ? <Text style={{ color: colors.mutedForeground }}>@{user.handle}</Text> : null}</View>
              <Text importantForAccessibility="no" style={[styles.check, { color: checked ? '#4299ff' : colors.mutedForeground }]}>{checked ? '✓' : '○'}</Text>
            </Pressable>;
          })}
        </>}
      </ScrollView>
      <View style={[styles.footer, { borderColor: colors.mutedForeground + '35' }]}>
        {panel === 'members' && <>
          {action('Leave group', () => setPanel('leave'))}
          {action('Add people', () => setPanel('pick'), !group?.canMessage || limit < 1, true)}
        </>}
        {panel === 'leave' && <>
          {action('Cancel', () => setPanel('members'), busy)}
          {action(busy ? 'Leaving…' : 'Leave group', () => void submit(), busy, true)}
        </>}
        {panel === 'pick' && <>
          {action('Cancel', () => group ? setPanel('members') : onClose(), busy)}
          {action(busy ? 'Saving…' : group ? 'Add selected' : 'Start group', () => void submit(), busy || chosen.length < (group ? 1 : 2), true)}
        </>}
      </View>
    </SafeAreaView>
  </Modal>;
}

const styles = StyleSheet.create({
  sheet: { flex: 1 },
  header: { minHeight: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, gap: 8 },
  heading: { flex: 1, fontSize: 22, fontWeight: '700' },
  content: { padding: 18, gap: 10 },
  section: { fontSize: 16, fontWeight: '600' },
  input: { minHeight: 48, paddingHorizontal: 12, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, fontSize: 16 },
  row: { minHeight: 54, flexDirection: 'row', alignItems: 'center', paddingVertical: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  person: { flex: 1, gap: 2 },
  name: { fontSize: 16, fontWeight: '500' },
  check: { fontSize: 21, paddingHorizontal: 10 },
  footer: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, padding: 12, borderTopWidth: StyleSheet.hairlineWidth },
  button: { minHeight: 44, justifyContent: 'center', borderRadius: 9, paddingHorizontal: 14 },
  action: { fontSize: 15, fontWeight: '600' },
  disabled: { opacity: 0.45 },
  error: { color: '#dc4656', fontSize: 15 },
});
