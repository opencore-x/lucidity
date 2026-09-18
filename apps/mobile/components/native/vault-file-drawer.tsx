import * as React from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useReducedMotion } from 'react-native-reanimated';
import { Moon, Search, Sun, X } from 'lucide-react-native';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { FONTS } from '@/lib/fonts';
import { vaultRows, vaultTreeRows, type VaultTreeRow } from '@/lib/notes/vault-browser';
import type { VaultFile } from '@/lib/notes/types';
import { VaultFileRow } from './vault-file-row';
import { useVaultSearch } from '@/hooks/useVaultSearch';
import type { NotesSearchController } from '@/lib/vault-search/notes-controller';

export function VaultFileDrawer({
  open,
  onClose,
  onOpen,
  onDelete,
  busy = false,
  files,
  currentPath,
  cloud,
  loading,
  error,
  refreshing,
  onRefresh,
  searchSource,
}: {
  searchSource?: NotesSearchController;
  open: boolean;
  onClose(): void;
  onOpen(file: VaultFile): void;
  onDelete?(file: VaultFile): void;
  busy?: boolean;
  files: VaultFile[];
  currentPath?: string;
  cloud: boolean;
  loading: boolean;
  error?: string;
  refreshing: boolean;
  onRefresh(): void;
}) {
  const colors = useThemeColors();
  const { colorScheme, setColorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const AppearanceIcon = dark ? Sun : Moon;
  const safe = useSafeAreaInsets();
  const reduceMotion = useReducedMotion();
  const { width } = useWindowDimensions();
  const drawerWidth = Math.min(380, width * 0.88);
  const surface = dark ? '#191A1B' : '#F4F5F4';
  const [mounted, setMounted] = React.useState(open);
  const [query, setQuery] = React.useState('');
  const search = useVaultSearch(searchSource, query, files, open);
  const [expanded, setExpanded] = React.useState<Set<string>>(() => new Set());
  const progress = React.useRef(new Animated.Value(open ? 1 : 0)).current;
  const selected = React.useRef<{ file: VaultFile; action: 'open' | 'delete' } | undefined>(
    undefined
  );

  // Present the selected file only after the native modal has gone away. In
  // particular, QuickLook must not try to present over a dismissing drawer.
  const finishClose = React.useCallback(() => {
    const selection = selected.current;
    selected.current = undefined;
    if (selection?.action === 'delete') onDelete?.(selection.file);
    else if (selection) onOpen(selection.file);
  }, [onOpen, onDelete]);
  const finishRef = React.useRef(finishClose);
  finishRef.current = finishClose;
  React.useEffect(() => {
    if (open) {
      setMounted(true);
      setQuery('');
      setExpanded((previous) => {
        const next = new Set(previous);
        const parts = currentPath?.split('/') ?? [];
        for (let i = 1; i < parts.length; i++) next.add(parts.slice(0, i).join('/'));
        return next;
      });
    }
    const animation = Animated.timing(progress, {
      toValue: open ? 1 : 0,
      duration: reduceMotion ? 0 : open ? 240 : 180,
      easing: open ? Easing.out(Easing.cubic) : Easing.in(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished && !open) {
        setMounted(false);
        if (Platform.OS !== 'ios') finishRef.current();
      }
    });
    return () => animation.stop();
  }, [open, currentPath, progress, reduceMotion]);

  const rows = React.useMemo<VaultTreeRow[]>(
    () =>
      query.trim()
        ? (searchSource ? search.files : vaultRows(files, '', 'all', query)).map((row) => ({
            ...row,
            depth: 0,
          }))
        : vaultTreeRows(files, expanded),
    [files, query, expanded, searchSource, search.files]
  );
  const toggle = (path: string) =>
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });

  return (
    <Modal
      transparent
      visible={mounted}
      animationType="none"
      presentationStyle="overFullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
      onDismiss={finishClose}>
      <View
        style={{ flex: 1 }}
        pointerEvents={open ? 'auto' : 'none'}
        accessibilityViewIsModal
        onAccessibilityEscape={onClose}>
        <Animated.View
          style={{
            position: 'absolute',
            inset: 0,
            backgroundColor: '#000',
            opacity: progress.interpolate({ inputRange: [0, 1], outputRange: [0, 0.4] }),
          }}
        />
        <Pressable
          accessibilityLabel="Dismiss file drawer"
          accessibilityRole="button"
          onPress={onClose}
          style={{ position: 'absolute', top: 0, left: 0, bottom: 0, width: width - drawerWidth }}
        />
        <Animated.View
          testID="file-drawer"
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            width: drawerWidth,
            backgroundColor: colors.background,
            borderLeftWidth: 0.5,
            borderColor: colors.border,
            transform: [
              {
                translateX: progress.interpolate({
                  inputRange: [0, 1],
                  outputRange: [drawerWidth, 0],
                }),
              },
            ],
          }}>
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={{ flex: 1, paddingTop: safe.top + 8, paddingBottom: safe.bottom }}>
            <View style={{ paddingHorizontal: 20, gap: 16, paddingBottom: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text
                    accessibilityRole="header"
                    style={{ fontFamily: FONTS.semibold, fontSize: 22, color: colors.foreground }}>
                    Files
                  </Text>
                  <Text
                    style={{
                      fontFamily: FONTS.regular,
                      fontSize: 12,
                      color: colors.mutedForeground,
                    }}>
                    Lucidity · {cloud ? 'iCloud Drive' : 'On this device'}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={dark ? 'Switch to light mode' : 'Switch to dark mode'}
                  onPress={() => setColorScheme(dark ? 'light' : 'dark')}
                  style={({ pressed }) => ({
                    width: 44,
                    height: 44,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: pressed ? 0.5 : 1,
                  })}>
                  <AppearanceIcon size={21} strokeWidth={1.5} color={colors.foreground} />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close file drawer"
                  onPress={onClose}
                  style={({ pressed }) => ({
                    width: 44,
                    height: 44,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: pressed ? 0.5 : 1,
                  })}>
                  <X size={22} strokeWidth={1.5} color={colors.foreground} />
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
                <Search size={17} strokeWidth={1.5} color={colors.mutedForeground} />
                <TextInput
                  accessibilityLabel="Find a file"
                  placeholder="Search names and contents…"
                  placeholderTextColor={colors.mutedForeground}
                  value={query}
                  onChangeText={setQuery}
                  autoCorrect={false}
                  autoCapitalize="none"
                  clearButtonMode="while-editing"
                  returnKeyType="search"
                  style={{
                    flex: 1,
                    paddingVertical: 11,
                    fontSize: 16,
                    fontFamily: FONTS.regular,
                    color: colors.foreground,
                  }}
                />
              </View>
              {!!query.trim() &&
                !!searchSource &&
                (search.busy || search.pending > 0 || search.error) && (
                  <Text
                    accessibilityLiveRegion="polite"
                    style={{
                      color: colors.mutedForeground,
                      fontFamily: FONTS.regular,
                      fontSize: 12,
                    }}>
                    {search.error ||
                      (search.busy
                        ? 'Searching your notes…'
                        : 'Some note contents are still downloading or unavailable.')}
                  </Text>
                )}
            </View>
            <FlatList
              data={error ? [] : rows}
              keyExtractor={(item) => item.kind + ':' + item.path}
              contentInsetAdjustmentBehavior="never"
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              refreshing={refreshing && !loading}
              onRefresh={onRefresh}
              contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 24 }}
              renderItem={({ item }) => (
                <VaultFileRow
                  item={item}
                  expanded={expanded.has(item.path)}
                  selected={item.path === currentPath}
                  showPath={!!query.trim()}
                  disabled={busy}
                  onDelete={
                    item.kind === 'note' && onDelete
                      ? () => {
                          selected.current = { file: item, action: 'delete' };
                          onClose();
                        }
                      : undefined
                  }
                  onPress={() => {
                    if (item.kind === 'folder') toggle(item.path);
                    else {
                      selected.current = { file: item, action: 'open' };
                      onClose();
                    }
                  }}
                />
              )}
              ListEmptyComponent={
                <View style={{ padding: 20, gap: 12 }}>
                  {loading || (!!query.trim() && search.busy) ? (
                    <ActivityIndicator accessibilityLabel="Loading files" />
                  ) : (
                    <Text
                      selectable
                      style={{ color: colors.mutedForeground, fontFamily: FONTS.regular }}>
                      {error || (query.trim() ? 'No files match your search.' : 'No files yet.')}
                    </Text>
                  )}
                  {!!error && (
                    <Pressable
                      onPress={onRefresh}
                      accessibilityRole="button"
                      style={{ minHeight: 44, justifyContent: 'center' }}>
                      <Text style={{ color: colors.foreground, fontFamily: FONTS.medium }}>
                        Try again
                      </Text>
                    </Pressable>
                  )}
                </View>
              }
            />
          </KeyboardAvoidingView>
        </Animated.View>
      </View>
    </Modal>
  );
}
