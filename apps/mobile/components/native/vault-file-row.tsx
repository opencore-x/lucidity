import { ActivityIndicator, Alert, Platform, Pressable, Text, View } from 'react-native';
import { ChevronDown, ChevronRight, File, FileText, Folder, FolderOpen } from 'lucide-react-native';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { FONTS } from '@/lib/fonts';
import type { VaultTreeRow } from '@/lib/notes/vault-browser';
import { SearchExcerpt } from './search-excerpt';

export function VaultFileRow({
  item,
  expanded = false,
  selected = false,
  showPath = false,
  disabled = false,
  opening = false,
  onPress,
  onExport,
  onDelete,
}: {
  item: VaultTreeRow;
  expanded?: boolean;
  selected?: boolean;
  showPath?: boolean;
  disabled?: boolean;
  opening?: boolean;
  onPress(): void;
  onExport?: () => void;
  onDelete?: () => void;
}) {
  const colors = useThemeColors();
  const dark = useColorScheme().colorScheme === 'dark';
  const surface = dark ? '#191A1B' : '#F4F5F4';
  const accent = dark ? '#9CBFFF' : '#285DA8';
  const muted = colors.mutedForeground;
  const directory = item.kind === 'folder';
  const Icon = directory
    ? expanded
      ? FolderOpen
      : Folder
    : item.kind === 'note'
      ? FileText
      : File;
  const filename = item.path.split('/').pop() ?? item.title;
  const title = item.kind === 'note' ? filename.replace(/\.md$/i, '') : filename;
  const context =
    !directory && showPath && item.path.includes('/')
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
      accessibilityState={{ selected, disabled, ...(directory ? { expanded } : {}) }}
      accessibilityHint={
        directory
          ? 'Expand or collapse folder'
          : item.kind === 'note'
            ? 'Open Markdown note'
            : 'Preview attachment'
      }
      disabled={disabled}
      onPress={onPress}
      onLongPress={
        onExport || onDelete
          ? () =>
              Alert.alert(filename, undefined, [
                ...(onExport ? [{ text: 'Export a copy', onPress: onExport }] : []),
                ...(onDelete
                  ? [{ text: 'Delete', style: 'destructive' as const, onPress: onDelete }]
                  : []),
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
          (expanded ? (
            <ChevronDown size={12} color={muted} />
          ) : (
            <ChevronRight size={12} color={muted} />
          ))}
      </View>
      <Icon size={18} strokeWidth={1.5} color={selected ? accent : muted} />
      <View style={{ flex: 1, gap: 4 }}>
        <Text
          numberOfLines={1}
          style={{
            color: selected ? accent : colors.foreground,
            fontFamily: directory || selected ? FONTS.medium : FONTS.regular,
            fontSize: 15,
          }}>
          {title}
        </Text>
        {!!context && (
          <Text numberOfLines={1} style={{ color: muted, fontFamily: FONTS.regular, fontSize: 12 }}>
            {context}
          </Text>
        )}
        {!!issue && (
          <Text style={{ color: accent, fontFamily: FONTS.regular, fontSize: 12 }}>{issue}</Text>
        )}
        {!directory && item.searchMatch?.anchor && (
          <SearchExcerpt text={item.searchMatch.excerpt} query={item.searchMatch.query} />
        )}
      </View>
      {opening ? (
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
