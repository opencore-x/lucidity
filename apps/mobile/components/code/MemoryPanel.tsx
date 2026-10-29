import * as React from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { uuidv7 } from 'uuidv7';
import type { MemoryCommand, MemoryRecord } from '@lucidity/shared';
import { useThemeColors } from '@/hooks/useColorScheme';
import { FONTS } from '@/lib/fonts';

export function MemoryPanel({ memories, projects = [], projectId, onScope, onCommand, onSource, loading, error, notice, onMore, onRefresh }: {
  memories: MemoryRecord[]; projects?: { id: string; name: string; key?: string | null }[]; projectId?: string;
  onScope?: (id?: string) => void; onCommand?: (command: MemoryCommand) => Promise<void>; onSource?: (href: string) => void;
  loading?: boolean; error?: string; notice?: string; onMore?: () => void; onRefresh?: () => void;
}) {
  const colors = useThemeColors(), insets = useSafeAreaInsets();
  const [editor, setEditor] = React.useState<{ record?: MemoryRecord; operationId: string }>();
  const [key, setKey] = React.useState(''), [text, setText] = React.useState('');
  const [busy, setBusy] = React.useState(false), [failure, setFailure] = React.useState<string>();
  const [history, setHistory] = React.useState<string>(), [scopes, setScopes] = React.useState(false);
  const body = { fontFamily: FONTS.regular, fontSize: 17, color: colors.foreground };
  const action = (label: string, press: () => void, disabled = false) => <Pressable accessibilityRole="button" accessibilityLabel={label}
    disabled={disabled} onPress={press} style={{ minHeight: 48, justifyContent: 'center', opacity: disabled ? 0.4 : 1 }}>
    <Text style={[body, { fontFamily: FONTS.semibold }]}>{label}</Text>
  </Pressable>;
  const edit = (record?: MemoryRecord) => {
    setEditor({ record, operationId: uuidv7() }); setKey(record?.key ?? ''); setText(record?.text ?? ''); setFailure(undefined);
  };
  const save = async (command: MemoryCommand) => {
    if (!onCommand || busy) return;
    setBusy(true); setFailure(undefined);
    try { await onCommand(command); setEditor(undefined); }
    catch (e) { setFailure(e instanceof Error ? e.message : 'Could not save. Try again.'); }
    finally { setBusy(false); }
  };
  const forget = (record: MemoryRecord) => Alert.alert('Forget this memory?',
    'This removes the learned memory and suppresses its supporting conversations in recall and timelines. Original chats remain. Start a fresh chat to discard context already sent to a provider.',
    [{ text: 'Cancel', style: 'cancel' }, { text: 'Forget', style: 'destructive', onPress: () => { void save({ action: 'forget',
      id: record.id, expectedVersion: record.version, operationId: uuidv7(), projectId }); } }]);
  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={100}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 24, paddingBottom: insets.bottom + 24, gap: 20 }}>
      {editor ? <View style={{ gap: 16 }}>
        <Text accessibilityRole="header" style={[body, { fontSize: 22, fontFamily: FONTS.semibold }]}>{editor.record ? 'Correct memory' : 'Remember something'}</Text>
        <Text style={body}>Save a stable preference or decision in your own words. Your entry is marked as explicitly stated.</Text>
        <TextInput accessibilityLabel="Memory subject" placeholder="Subject, such as working hours" placeholderTextColor={colors.mutedForeground}
          value={key} onChangeText={value => { setKey(value); setEditor({ ...editor, operationId: uuidv7() }); }} editable={!editor.record && !busy} maxLength={200}
          style={[body, { paddingVertical: 12, borderBottomWidth: 1, borderColor: colors.border }]} />
        <TextInput accessibilityLabel="Memory text" placeholder="What should Lucid remember?" placeholderTextColor={colors.mutedForeground}
          value={text} onChangeText={value => { setText(value); setEditor({ ...editor, operationId: uuidv7() }); }} multiline maxLength={4000} editable={!busy}
          style={[body, { minHeight: 140, textAlignVertical: 'top', paddingVertical: 12, borderBottomWidth: 1, borderColor: colors.border }]} />
        {action('Save memory', () => { void save(editor.record ? { action: 'correct', id: editor.record.id, expectedVersion: editor.record.version,
          operationId: editor.operationId, projectId, text, certainty: 'explicit', sources: [] } : {
          action: 'remember', operationId: editor.operationId, projectId, key, text, certainty: 'explicit', sources: [] }); }, busy || !onCommand || !key.trim() || !text.trim())}
        {action('Cancel', () => setEditor(undefined), busy)}
        {!editor.record && failure?.includes('forgotten') ? action('Remember again', () => Alert.alert('Remember this again?',
          'This explicitly restores the memory and allows its retained supporting conversations to appear in recall again.', [
            { text: 'Cancel', style: 'cancel' }, { text: 'Remember again', onPress: () => { void save({ action: 'remember', operationId: uuidv7(),
              projectId, key, text, certainty: 'explicit', sources: [], reRemember: true }); } },
          ]), busy || !onCommand) : null}
      </View> : <>
        <Text style={body}>Memories are private to you. Selecting a project organizes them without sharing them with its members.</Text>
        {onScope ? action(`Scope: ${projects.find(p => p.id === projectId)?.name ?? 'Personal'}`, () => setScopes(!scopes), busy) : null}
        {scopes ? <View>{action('Personal memories', () => { onScope?.(); setScopes(false); })}
          {projects.map(p => <View key={p.id}>{action(p.key ? `${p.key} · ${p.name}` : p.name, () => { onScope?.(p.id); setScopes(false); })}</View>)}</View> : null}
        {onCommand ? action('Remember something', () => edit(), busy || loading) : null}
        {!memories.length && !loading && !error && !notice ? <Text style={body}>No saved memories in this scope.</Text> : null}
        {memories.map(record => <View key={record.id} style={{ gap: 10, paddingVertical: 16, borderTopWidth: 1, borderColor: colors.border }}>
          <Text accessibilityRole="header" style={[body, { fontFamily: FONTS.semibold }]}>{record.key}</Text>
          <Text selectable style={body}>{record.text || 'The supporting source changed or is unavailable.'}</Text>
          <Text style={[body, { color: colors.mutedForeground, fontSize: 14 }]}>{record.certainty === 'unknown' ? 'Imported · provenance unknown' : record.certainty === 'inferred' ? 'Inferred from sources' : 'Explicitly stated'} · Revision {record.version}</Text>
          {record.sources.map((source, i) => source.href && onSource ? <View key={source.id}>{action(`Read source ${i + 1}`, () => onSource(source.href!))}</View> : null)}
          {record.history.length ? action(history === record.id ? 'Hide earlier versions' : 'Earlier versions', () => setHistory(history === record.id ? undefined : record.id)) : null}
          {history === record.id ? record.history.map(h => <Text key={h.version} selectable style={[body, { color: colors.mutedForeground }]}>{`Revision ${h.version} · ${new Date(h.at).toLocaleDateString()}\n${h.text}`}</Text>) : null}
          {onCommand ? <View>{action('Correct memory', () => edit(record), busy)}{action('Forget memory', () => forget(record), busy)}</View> : null}
        </View>)}
        {onMore ? action('Load more memories', onMore, loading) : null}
        {onRefresh ? action('Refresh memories', onRefresh, loading || busy) : null}
      </>}
      {loading || busy ? <ActivityIndicator accessibilityLabel="Updating memories" /> : null}
      {error || failure ? <Text accessibilityRole="alert" style={body}>{failure ?? error}</Text> : null}
      {notice ? <Text style={[body, { color: colors.mutedForeground }]}>{notice}</Text> : null}
    </ScrollView>
  </KeyboardAvoidingView>;
}
