import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { ANDROID_ACCENT } from '@/lib/androidTheme';
import type { NoteSummary } from '@/lib/notes';

const MUTED_GRAY = '#8E8E93';

function folderOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx === -1 ? '' : path.slice(0, idx);
}

/**
 * Android twin of the note row: a document glyph, the note's title, and the folder it sits in.
 *
 * Row content only — the shim's `Section` draws the card and insets every child, so nothing
 * here adds a surface or horizontal padding of its own.
 *
 * The leading glyph is the accent rather than iOS's `#0A84FF`. That blue would be the only hue
 * on an app seeded from black, and the accent (white on dark, black on light) keeps the same
 * "this is the thing" weight the blue was carrying.
 */
export function NoteRow({ note, onOpen }: { note: NoteSummary; onOpen: () => void }) {
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const folder = folderOf(note.path);

  return (
    <Pressable
      onPress={onOpen}
      android_ripple={{ color: dark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.08)' }}
      accessibilityRole="button"
      style={styles.row}>
      <SfIcon name="doc.text" size={20} color={ANDROID_ACCENT[dark ? 'dark' : 'light']} />
      <View style={styles.body}>
        <Text numberOfLines={1} style={[styles.title, { color: COLORS[dark ? 'dark' : 'light'].foreground }]}>
          {note.title}
        </Text>
        {folder ? (
          <Text numberOfLines={1} style={styles.folder}>
            {folder}
          </Text>
        ) : null}
      </View>
      <SfIcon name="chevron.right" size={12} color={MUTED_GRAY} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 2 },
  body: { flex: 1, gap: 2 },
  title: { fontSize: 17 },
  folder: { fontSize: 12, color: MUTED_GRAY },
});
