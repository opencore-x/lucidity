import * as React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GLOW_VARIANTS } from '@/components/native/glowVariants';
import { COLORS } from '@/lib/theme';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useEnvStore } from '@/stores/envStore';

const ACCENT = '#0A84FF';

// Gallery entries = an explicit "Off" choice, then every real variant. Off has no
// Component (renders nothing); selecting it sets the chat glow style to 'none'.
type Entry = {
  key: string;
  name: string;
  description: string;
  restCapable: boolean;
  Component?: React.ComponentType<{ scheme: 'dark' | 'light' }>;
};
const OFF: Entry = { key: 'none', name: 'Off', description: 'No glow behind the chat', restCapable: false };
const ENTRIES: Entry[] = [OFF, ...GLOW_VARIANTS];

/** Preview + picker for the Ask Lucid chat's ambient glow. Each entry renders
 *  full-bleed; tap Next/Prev to cycle, ☀/☾ to preview either theme, and "Use this
 *  style" to save it. Reachable from Settings → Chat Glow. */
export default function GlowGalleryScreen() {
  const system = useColorScheme();
  const [scheme, setScheme] = React.useState<'dark' | 'light'>(system.colorScheme === 'light' ? 'light' : 'dark');
  const glowStyle = useEnvStore((s) => s.glowStyle);
  const setGlowStyle = useEnvStore((s) => s.setGlowStyle);

  // Open on the currently-selected style so the gallery reflects the live choice.
  const initialIndex = Math.max(0, ENTRIES.findIndex((e) => e.key === glowStyle));
  const [index, setIndex] = React.useState(initialIndex);
  const insets = useSafeAreaInsets();

  const entry = ENTRIES[index]!;
  const Glow = entry.Component;
  const isCurrent = entry.key === glowStyle;
  const bg = COLORS[scheme].background;
  const fg = COLORS[scheme].foreground;
  const muted = scheme === 'dark' ? '#8E8E93' : '#6B7280';

  const next = () => setIndex((i) => (i + 1) % ENTRIES.length);
  const prev = () => setIndex((i) => (i - 1 + ENTRIES.length) % ENTRIES.length);

  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      <Stack.Screen options={{ title: 'Chat Glow', headerShown: true }} />

      {/* The glow, keyed so switching entries fully remounts (clean reset). */}
      {Glow ? <Glow key={entry.key} scheme={scheme} /> : null}

      {/* Label — content already starts below the opaque header, so no top inset. */}
      <View style={{ position: 'absolute', top: 12, left: 0, right: 0, alignItems: 'center', paddingHorizontal: 24 }} pointerEvents="none">
        <Text style={{ color: fg, fontSize: 22, fontWeight: '700' }}>{entry.name}</Text>
        <Text style={{ color: muted, fontSize: 14, marginTop: 4, textAlign: 'center' }}>{entry.description}</Text>
        <Text style={{ color: muted, fontSize: 12, marginTop: 6, letterSpacing: 1 }}>
          {index + 1} / {ENTRIES.length}
          {entry.restCapable ? '  ·  can glow at rest' : ''}
        </Text>
      </View>

      {/* Controls */}
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: insets.bottom + 24, paddingHorizontal: 24, gap: 14 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8 }}>
          {ENTRIES.map((e, i) => (
            <View
              key={e.key}
              style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: i === index ? ACCENT : muted, opacity: i === index ? 1 : 0.4 }}
            />
          ))}
        </View>

        <Pressable
          onPress={() => setGlowStyle(entry.key)}
          disabled={isCurrent}
          style={({ pressed }) => ({
            height: 52,
            borderRadius: 14,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: isCurrent ? 'transparent' : ACCENT,
            borderWidth: isCurrent ? 1 : 0,
            borderColor: muted,
            opacity: pressed ? 0.7 : 1,
          })}>
          <Text style={{ color: isCurrent ? muted : '#FFFFFF', fontSize: 17, fontWeight: '600' }}>
            {isCurrent ? '✓ Current style' : 'Use this style'}
          </Text>
        </Pressable>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <GalleryButton label="‹ Prev" onPress={prev} scheme={scheme} />
          <GalleryButton label="Next ›" onPress={next} scheme={scheme} />
          <Pressable
            onPress={() => setScheme((s) => (s === 'dark' ? 'light' : 'dark'))}
            hitSlop={10}
            style={{ width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: muted }}>
            <Text style={{ fontSize: 20 }}>{scheme === 'dark' ? '☀' : '☾'}</Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function GalleryButton({ label, onPress, scheme }: { label: string; onPress: () => void; scheme: 'dark' | 'light' }) {
  const border = scheme === 'dark' ? '#3A3A3C' : '#D1D1D6';
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        height: 52,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'transparent',
        borderWidth: 1,
        borderColor: border,
        opacity: pressed ? 0.7 : 1,
      })}>
      <Text style={{ color: scheme === 'dark' ? '#FFFFFF' : '#000000', fontSize: 17, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  );
}
