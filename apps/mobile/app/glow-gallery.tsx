import * as React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GLOW_VARIANTS } from '@/components/native/glowVariants';
import { COLORS } from '@/lib/theme';
import { useColorScheme } from '@/hooks/useColorScheme';

const ACCENT = '#0A84FF';

/** A standalone playground to compare ambient-glow designs for the Ask Lucid chat.
 *  Each variant renders full-bleed; tap Next/Prev to cycle, and ☀/☾ to preview in
 *  either theme. Reachable from Settings → Developer while Developer Mode is on. */
export default function GlowGalleryScreen() {
  const system = useColorScheme();
  const [scheme, setScheme] = React.useState<'dark' | 'light'>(system.colorScheme === 'light' ? 'light' : 'dark');
  const [index, setIndex] = React.useState(0);
  const insets = useSafeAreaInsets();

  const variant = GLOW_VARIANTS[index]!;
  const Glow = variant.Component;
  const bg = COLORS[scheme].background;
  const fg = COLORS[scheme].foreground;
  const muted = scheme === 'dark' ? '#8E8E93' : '#6B7280';

  const next = () => setIndex((i) => (i + 1) % GLOW_VARIANTS.length);
  const prev = () => setIndex((i) => (i - 1 + GLOW_VARIANTS.length) % GLOW_VARIANTS.length);

  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      <Stack.Screen options={{ title: 'Glow Gallery', headerShown: true }} />

      {/* The glow, keyed so switching variants fully remounts (clean fade/reset). */}
      <Glow key={variant.key} scheme={scheme} />

      {/* Label — content already starts below the opaque header, so no top inset. */}
      <View style={{ position: 'absolute', top: 12, left: 0, right: 0, alignItems: 'center', paddingHorizontal: 24 }} pointerEvents="none">
        <Text style={{ color: fg, fontSize: 22, fontWeight: '700' }}>{variant.name}</Text>
        <Text style={{ color: muted, fontSize: 14, marginTop: 4, textAlign: 'center' }}>{variant.description}</Text>
        <Text style={{ color: muted, fontSize: 12, marginTop: 6, letterSpacing: 1 }}>
          {index + 1} / {GLOW_VARIANTS.length}
        </Text>
      </View>

      {/* Controls */}
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: insets.bottom + 24, paddingHorizontal: 24, gap: 14 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 8 }}>
          {GLOW_VARIANTS.map((v, i) => (
            <View
              key={v.key}
              style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: i === index ? ACCENT : muted, opacity: i === index ? 1 : 0.4 }}
            />
          ))}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <GalleryButton label="‹ Prev" onPress={prev} scheme={scheme} />
          <GalleryButton label="Next ›" onPress={next} scheme={scheme} primary />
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

function GalleryButton({ label, onPress, scheme, primary }: { label: string; onPress: () => void; scheme: 'dark' | 'light'; primary?: boolean }) {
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
        backgroundColor: primary ? ACCENT : 'transparent',
        borderWidth: primary ? 0 : 1,
        borderColor: border,
        opacity: pressed ? 0.7 : 1,
      })}>
      <Text style={{ color: primary ? '#FFFFFF' : scheme === 'dark' ? '#FFFFFF' : '#000000', fontSize: 17, fontWeight: '600' }}>
        {label}
      </Text>
    </Pressable>
  );
}
