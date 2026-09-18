import * as React from 'react';
import {
  ActivityIndicator,
  ActionSheetIOS,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReducedMotion } from 'react-native-reanimated';
import {
  ChevronRight,
  ChevronDown,
  Clock3,
  Ellipsis,
  FilePlus2,
  Cloud,
  File,
  FileText,
  Folder,
  FolderOpen,
  Info,
  LockKeyhole,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react-native';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { FONTS } from '@/lib/fonts';
import { notePath, vaultRows, vaultTreeRows, type VaultTreeRow } from '@/lib/notes/vault-browser';
import type { VaultFile } from '@/lib/notes/types';

export interface VaultBrowserProps {
  files: VaultFile[];
  cloud: boolean;
  loading: boolean;
  error?: string;
  refreshing: boolean;
  importing: boolean;
  opening?: string;
  bottomInset?: number;
  onRefresh(): void;
  onOpen(file: VaultFile): void;
  onCreate(path: string, title: string): Promise<void>;
  onImport?: (folder: string) => void;
  onExport?: (file: VaultFile) => void;
}

export function VaultBrowser(props: VaultBrowserProps) {
  const {
    files,
    cloud,
    loading,
    error,
    refreshing,
    importing,
    opening,
    onRefresh,
    onOpen,
    onCreate,
    onImport,
    onExport,
  } = props;
  const colors = useThemeColors();
  const dark = useColorScheme().colorScheme === 'dark';
  const safe = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const { width } = useWindowDimensions();
  const horizontal = Math.max(20, (width - 720) / 2);
  const surface = dark ? '#191A1B' : '#F4F5F4';
  const accent = dark ? '#9CBFFF' : '#285DA8';
  const muted = colors.mutedForeground;
  const [folder, setFolder] = React.useState('');
  const [query, setQuery] = React.useState('');
  const [view, setView] = React.useState<'files' | 'recent'>('files');
  const [expanded, setExpanded] = React.useState<Set<string>>(() => new Set());
  const [privacy, setPrivacy] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [name, setName] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [createError, setCreateError] = React.useState('');
  const rows = React.useMemo<VaultTreeRow[]>(() => {
    if (query.trim())
      return vaultRows(files, '', 'all', query).map((row) => ({ ...row, depth: 0 }));
    if (view === 'recent')
      return files
        .filter((file) => file.kind === 'note')
        .sort((a, b) => b.modifiedAt - a.modifiedAt)
        .slice(0, 50)
        .map((file) => ({ ...file, depth: 0 }));
    return vaultTreeRows(files, expanded);
  }, [files, expanded, query, view]);
  const noteCount = files.filter((file) => file.kind === 'note').length;
  const attachmentCount = files.length - noteCount;
  const noteCountLabel = `${noteCount} ${noteCount === 1 ? 'note' : 'notes'}`;
  const toggleFolder = (path: string) => {
    setFolder(expanded.has(path) ? '' : path);
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };
  function more() {
    const actions = [
      ...(onImport ? [{ title: 'Import files', action: () => onImport(folder) }] : []),
      { title: 'Storage & privacy', action: () => setPrivacy(true) },
      {
        title: 'Collapse folders',
        action: () => {
          setExpanded(new Set());
          setFolder('');
        },
      },
    ];
    if (Platform.OS === 'ios')
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: [...actions.map(({ title }) => title), 'Cancel'],
          cancelButtonIndex: actions.length,
        },
        (index) => actions[index]?.action()
      );
    else
      Alert.alert('Notes', undefined, [
        ...actions.map(({ title, action }) => ({ text: title, onPress: action })),
        { text: 'Cancel', style: 'cancel' },
      ]);
  }
  const busy = importing || !!opening;
  const text = { color: colors.foreground, fontFamily: FONTS.regular };
  const label = { ...text, fontFamily: FONTS.semibold };

  async function create() {
    setCreateError('');
    setSaving(true);
    try {
      const path = notePath(name, folder);
      await onCreate(path, name.trim().replace(/\.md$/i, ''));
      setCreating(false);
      setName('');
    } catch (failure) {
      setCreateError(
        failure instanceof Error ? failure.message : 'Your note could not be created. Try again.'
      );
    } finally {
      setSaving(false);
    }
  }

  function renderRow({ item }: { item: VaultTreeRow }) {
    const directory = item.kind === 'folder';
    const open = directory && expanded.has(item.path);
    const Icon = directory ? (open ? FolderOpen : Folder) : item.kind === 'note' ? FileText : File;
    const selected = directory && folder === item.path;
    const filename = item.path.split('/').pop() ?? item.title;
    const title = item.kind === 'note' ? filename.replace(/\.md$/i, '') : filename;
    const context =
      !directory && (query.trim() || view === 'recent') && item.path.includes('/')
        ? item.path.slice(0, item.path.lastIndexOf('/'))
        : '';
    const issue =
      !directory &&
      (item.hasConflicts
        ? 'Another iCloud version'
        : item.uploadError
          ? 'Upload needs attention'
          : '');
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${directory ? 'folder' : item.kind}`}
        accessibilityState={directory ? { expanded: open, selected } : { disabled: busy }}
        accessibilityHint={
          directory
            ? 'Expand or collapse folder'
            : item.kind === 'note'
              ? 'Open Markdown note'
              : 'Preview attachment'
        }
        disabled={busy}
        onPress={() => (directory ? toggleFolder(item.path) : onOpen(item))}
        onLongPress={
          !directory && onExport
            ? () =>
                Alert.alert(filename, undefined, [
                  { text: 'Export a copy', onPress: () => onExport(item) },
                  { text: 'Cancel', style: 'cancel' },
                ])
            : undefined
        }
        style={({ pressed }) => ({
          minHeight: 48,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingVertical: context || issue ? 10 : 8,
          paddingRight: 12,
          paddingLeft: 8 + Math.min(item.depth, 8) * 18,
          borderRadius: 8,
          borderCurve: 'continuous',
          backgroundColor: pressed || selected ? surface : 'transparent',
        })}>
        <View style={{ width: 12 }}>
          {directory &&
            (open ? (
              <ChevronDown size={12} color={muted} />
            ) : (
              <ChevronRight size={12} color={muted} />
            ))}
        </View>
        <Icon size={18} strokeWidth={1.5} color={selected ? accent : muted} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text
            numberOfLines={1}
            style={{ ...text, fontFamily: directory ? FONTS.medium : FONTS.regular, fontSize: 15 }}>
            {title}
          </Text>
          {!!context && (
            <Text numberOfLines={1} style={{ ...text, color: muted, fontSize: 12 }}>
              {context}
            </Text>
          )}
          {!!issue && <Text style={{ ...text, color: accent, fontSize: 12 }}>{issue}</Text>}
        </View>
        {opening === item.path ? (
          <ActivityIndicator accessibilityLabel="Opening file" color={accent} />
        ) : (
          <Text
            style={{
              color: muted,
              fontSize: 11,
              fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
              fontVariant: ['tabular-nums'],
            }}>
            {directory ? item.count : item.kind === 'note' ? '.md' : ''}
          </Text>
        )}
      </Pressable>
    );
  }

  return (
    <>
      <FlatList
        style={{ flex: 1, backgroundColor: colors.background }}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        data={error ? [] : rows}
        keyExtractor={(item) => item.kind + ':' + item.path}
        renderItem={renderRow}
        refreshing={refreshing && !loading}
        onRefresh={onRefresh}
        contentContainerStyle={{
          paddingHorizontal: horizontal,
          paddingTop: 8,
          paddingBottom: safe.bottom + (props.bottomInset ?? 0) + 24,
        }}
        ListHeaderComponent={
          <View style={{ gap: 16, paddingBottom: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <FolderOpen size={18} color={muted} strokeWidth={1.5} />
              <View style={{ flex: 1, paddingLeft: 6 }}>
                <Text style={{ ...label, fontSize: 15 }}>Lucidity</Text>
                <Text style={{ ...text, color: muted, fontSize: 11, marginTop: 2 }}>
                  {cloud ? 'iCloud Drive' : 'On this device'}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="New note"
                accessibilityState={{ disabled: busy || loading || !!error }}
                disabled={busy || loading || !!error}
                onPress={() => {
                  setCreateError('');
                  setCreating(true);
                }}
                style={({ pressed }) => ({
                  width: 44,
                  height: 44,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: 10,
                  backgroundColor: pressed ? surface : 'transparent',
                  opacity: busy || loading || error ? 0.4 : 1,
                })}>
                <FilePlus2 size={21} color={colors.foreground} strokeWidth={1.5} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Notes options"
                disabled={busy}
                onPress={more}
                style={({ pressed }) => ({
                  width: 44,
                  height: 44,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: 10,
                  backgroundColor: pressed ? surface : 'transparent',
                })}>
                {importing ? (
                  <ActivityIndicator />
                ) : (
                  <Ellipsis size={22} color={muted} strokeWidth={1.5} />
                )}
              </Pressable>
            </View>
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                borderRadius: 10,
                backgroundColor: surface,
                paddingHorizontal: 12,
                minHeight: 44,
              }}>
              <Search size={17} strokeWidth={1.5} color={muted} />
              <TextInput
                accessibilityLabel="Search notes and files"
                placeholder="Search notes and files…"
                placeholderTextColor={muted}
                value={query}
                onChangeText={setQuery}
                autoCorrect={false}
                autoCapitalize="none"
                clearButtonMode="while-editing"
                returnKeyType="search"
                style={{ ...text, flex: 1, fontSize: 16, paddingVertical: 11 }}
              />
            </View>
            <View
              accessibilityRole="tablist"
              style={{
                flexDirection: 'row',
                borderBottomWidth: 0.5,
                borderColor: colors.border,
                gap: 24,
              }}>
              {(
                [
                  ['files', 'Files', Folder],
                  ['recent', 'Recent', Clock3],
                ] as const
              ).map(([value, title, Icon]) => (
                <Pressable
                  key={value}
                  accessibilityRole="tab"
                  accessibilityLabel={title}
                  accessibilityState={{ selected: view === value }}
                  onPress={() => {
                    setView(value);
                    setQuery('');
                  }}
                  style={({ pressed }) => ({
                    minHeight: 44,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 7,
                    borderBottomWidth: 2,
                    borderColor: view === value ? colors.foreground : 'transparent',
                    opacity: pressed ? 0.65 : 1,
                  })}>
                  <Icon
                    size={15}
                    color={view === value ? colors.foreground : muted}
                    strokeWidth={view === value ? 2 : 1.5}
                  />
                  <Text
                    style={{
                      ...label,
                      fontSize: 13,
                      color: view === value ? colors.foreground : muted,
                    }}>
                    {title}
                  </Text>
                </Pressable>
              ))}
              <Text
                style={{
                  ...text,
                  color: muted,
                  fontSize: 11,
                  marginLeft: 'auto',
                  alignSelf: 'center',
                  fontVariant: ['tabular-nums'],
                }}>
                {query.trim() ? `${rows.length} found` : noteCountLabel}
              </Text>
            </View>
            {files.some((file) => file.uploadError) && (
              <View
                accessibilityLiveRegion="polite"
                style={{ padding: 12, borderRadius: 10, backgroundColor: surface, gap: 6 }}>
                <Text style={{ ...label, fontSize: 14 }}>Some files haven’t reached iCloud</Text>
                <Text style={{ ...text, color: muted, fontSize: 13, lineHeight: 20 }}>
                  Check storage and connection. Keep Lucidity installed until they upload.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={onRefresh}
                  style={{ minHeight: 44, justifyContent: 'center' }}>
                  <Text style={{ ...label, color: accent }}>Check again</Text>
                </Pressable>
              </View>
            )}
          </View>
        }
        ListEmptyComponent={
          <View style={{ paddingVertical: 56, alignItems: 'center', gap: 12 }}>
            {loading ? (
              <ActivityIndicator color={accent} accessibilityLabel="Opening notes" />
            ) : error ? (
              <>
                <Info size={24} color={muted} />
                <Text
                  selectable
                  accessibilityLiveRegion="polite"
                  style={{ ...text, textAlign: 'center', lineHeight: 22 }}>
                  {error}
                </Text>
                <Pressable accessibilityRole="button" onPress={onRefresh} style={{ padding: 14 }}>
                  <Text style={{ ...label, color: accent }}>Try again</Text>
                </Pressable>
              </>
            ) : (
              <>
                <FileText size={28} color={muted} strokeWidth={1.5} />
                <Text style={{ ...label, fontSize: 17 }}>
                  {query.trim() ? 'No matching files' : 'No notes yet'}
                </Text>
                <Text
                  style={{
                    ...text,
                    color: muted,
                    fontSize: 14,
                    lineHeight: 21,
                    textAlign: 'center',
                  }}>
                  {query.trim()
                    ? 'Try a different name.'
                    : 'Create a Markdown note to start writing.'}
                </Text>
              </>
            )}
          </View>
        }
        ListFooterComponent={
          !error && rows.length > 0 ? (
            <Text style={{ ...text, color: muted, fontSize: 11, paddingTop: 24, paddingLeft: 8 }}>
              {view === 'recent' && !query.trim()
                ? 'Recently edited Markdown notes'
                : `${noteCountLabel}${attachmentCount ? ` · ${attachmentCount} ${attachmentCount === 1 ? 'attachment' : 'attachments'}` : ''}`}
            </Text>
          ) : null
        }
      />
      <Modal
        visible={privacy}
        animationType={reduceMotion ? 'none' : 'slide'}
        presentationStyle="pageSheet"
        onRequestClose={() => setPrivacy(false)}>
        <ScrollView
          style={{ backgroundColor: colors.background }}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{
            padding: 24,
            paddingTop: 30,
            paddingBottom: safe.bottom + 30,
            gap: 26,
            maxWidth: 640,
            width: '100%',
            alignSelf: 'center',
          }}>
          <View
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text accessibilityRole="header" style={{ ...label, fontSize: 25 }}>
              Storage & privacy
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close privacy details"
              onPress={() => setPrivacy(false)}
              hitSlop={12}>
              <X size={24} color={colors.foreground} />
            </Pressable>
          </View>
          {[
            {
              Icon: Cloud,
              title: cloud ? 'Your iCloud. Your files.' : 'Saved on this device',
              body: cloud
                ? 'Your notes and documents live on your devices and in your personal iCloud. Lucidity does not host a separate copy of this vault. You can access your files through Files or Finder.'
                : 'This build saves notes inside Lucidity on this device. Removing the app can remove these local files. iCloud vault storage is not enabled here.',
            },
            {
              Icon: FileText,
              title: 'Made to stay yours',
              body: cloud
                ? 'Notes are plain Markdown. Imported documents keep their original format. Export a copy whenever you want; importing never replaces a file with the same name.'
                : 'Notes are plain Markdown. Keep a separate copy of important notes before removing the app.',
            },
            {
              Icon: LockKeyhole,
              title: cloud ? 'Protected by Apple' : 'Protected by your device',
              body: cloud
                ? 'Your vault uses Apple’s device and iCloud protections. The level of cloud encryption follows your Apple Account settings, including Advanced Data Protection if you have enabled it.'
                : 'Local files use the protections provided by your device. Keep your own copies of important notes.',
            },
            {
              Icon: ShieldCheck,
              title: 'AI, with a clear boundary',
              body: 'When this vault is connected to Lucid on your computer, Lucid can read and edit its notes without asking for each file. Relevant content may be processed by your configured AI provider, including for enabled contextual features. Chat replies and summaries can contain information from your notes and follow those features’ storage settings.',
            },
            ...(cloud
              ? [
                  {
                    Icon: Folder,
                    title: 'Your vault survives the app',
                    body: 'Removing Lucidity does not request deletion of your iCloud folder. Files already stored in iCloud remain there. Changes that have not uploaded yet may be lost. iCloud sync is not a separate backup: edits and deliberate file deletions can sync too.',
                  },
                ]
              : []),
          ].map(({ Icon, title, body }) => (
            <View key={title} style={{ flexDirection: 'row', gap: 14 }}>
              <Icon size={21} color={accent} style={{ marginTop: 3 }} />
              <View style={{ flex: 1, gap: 7 }}>
                <Text style={{ ...label, fontSize: 16 }}>{title}</Text>
                <Text selectable style={{ ...text, color: muted, fontSize: 14, lineHeight: 22 }}>
                  {body}
                </Text>
              </View>
            </View>
          ))}
        </ScrollView>
      </Modal>
      <Modal
        visible={creating}
        animationType={reduceMotion ? 'none' : 'slide'}
        presentationStyle="pageSheet"
        onRequestClose={() => {
          if (!saving) setCreating(false);
        }}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1, backgroundColor: colors.background }}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              padding: 24,
              paddingTop: 32,
              gap: 22,
              maxWidth: 640,
              width: '100%',
              alignSelf: 'center',
            }}>
            <View
              style={{
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
              }}>
              <Text accessibilityRole="header" style={{ ...label, fontSize: 25 }}>
                New note
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancel new note"
                disabled={saving}
                onPress={() => setCreating(false)}
                hitSlop={12}>
                <X size={24} color={colors.foreground} />
              </Pressable>
            </View>
            <Text style={{ ...text, color: muted, fontSize: 14 }}>In {folder || 'Lucidity'}</Text>
            <TextInput
              autoFocus
              accessibilityLabel="Note name"
              autoCorrect={false}
              placeholder="Give it a name"
              placeholderTextColor={muted}
              value={name}
              onChangeText={setName}
              editable={!saving}
              onSubmitEditing={() => {
                if (name.trim() && !saving) void create();
              }}
              returnKeyType="done"
              style={{
                ...text,
                fontSize: 20,
                backgroundColor: surface,
                borderRadius: 14,
                padding: 16,
              }}
            />
            {!!createError && (
              <Text
                selectable
                accessibilityLiveRegion="polite"
                style={{ ...text, color: dark ? '#FFAFAF' : '#AC2929', lineHeight: 21 }}>
                {createError}
              </Text>
            )}
            <Pressable
              accessibilityRole="button"
              disabled={!name.trim() || saving}
              onPress={() => void create()}
              style={{
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: 48,
                borderRadius: 14,
                backgroundColor: colors.foreground,
                opacity: !name.trim() || saving ? 0.5 : 1,
              }}>
              {saving ? (
                <ActivityIndicator color={colors.background} />
              ) : (
                <Text
                  style={{ color: colors.background, fontFamily: FONTS.semibold, fontSize: 15 }}>
                  Create note
                </Text>
              )}
            </Pressable>
          </ScrollView>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}
