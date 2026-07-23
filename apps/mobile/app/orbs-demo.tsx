// Dev preview for the native ThinkingOrb port. Mirrors the web playground
// at https://orbs.jakubantalik.com — all six states, a size toggle and a
// speed control — so the Skia port can be eyeballed on the sim/device
// before deciding how to wire it into the Lucid chat. Navigate to
// `/orbs-demo`. Plain RN on purpose: the Skia <Canvas> lives happily in an
// RN view tree (unlike the @expo/ui SwiftUI bubbles).
import * as React from 'react';
import { ScrollView, View, Text, Pressable, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack } from 'expo-router';
import { ThinkingOrb } from '@/components/native/thinking-orb';
import type { OrbState, OrbSize } from '@/components/native/thinking-orb';

const STATES: OrbState[] = ['working', 'searching', 'solving', 'listening', 'composing', 'shaping'];
const SPEEDS = [0.5, 1, 2] as const;

export default function OrbsDemo() {
  const [state, setState] = React.useState<OrbState>('listening');
  const [size, setSize] = React.useState<OrbSize>(64);
  const [speed, setSpeed] = React.useState<number>(1);

  return (
    <SafeAreaView style={styles.root} edges={['bottom']}>
      <Stack.Screen options={{ title: 'Thinking Orbs' }} />
      <ScrollView contentContainerStyle={styles.content}>
        {/* Grid — every state animating at once, chat-avatar scale */}
        <Text style={styles.h}>All states · 64pt</Text>
        <View style={styles.grid}>
          {STATES.map((s) => (
            <View key={s} style={styles.cell}>
              <View style={styles.orbBox}>
                <ThinkingOrb state={s} size={64} theme="dark" />
              </View>
              <Text style={styles.caption}>{s}</Text>
            </View>
          ))}
        </View>

        {/* Inline scale — how it reads next to text */}
        <Text style={styles.h}>Inline · 20pt</Text>
        <View style={styles.inlineRow}>
          {STATES.map((s) => (
            <View key={s} style={styles.inlineChip}>
              <ThinkingOrb state={s} size={20} theme="dark" />
              <Text style={styles.inlineLabel}>{`${s}…`}</Text>
            </View>
          ))}
        </View>

        {/* Playground */}
        <Text style={styles.h}>Playground</Text>
        <View style={styles.stage}>
          <ThinkingOrb state={state} size={size} theme="dark" speed={speed} />
        </View>

        <Text style={styles.label}>State</Text>
        <View style={styles.pillRow}>
          {STATES.map((s) => (
            <Pill key={s} label={s} active={s === state} onPress={() => setState(s)} />
          ))}
        </View>

        <Text style={styles.label}>Size</Text>
        <View style={styles.pillRow}>
          {([64, 20] as OrbSize[]).map((sz) => (
            <Pill key={sz} label={`${sz}pt`} active={sz === size} onPress={() => setSize(sz)} />
          ))}
        </View>

        <Text style={styles.label}>Speed</Text>
        <View style={styles.pillRow}>
          {SPEEDS.map((sp) => (
            <Pill key={sp} label={`${sp}×`} active={sp === speed} onPress={() => setSpeed(sp)} />
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Pill({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.pill, active && styles.pillActive]}>
      <Text style={[styles.pillText, active && styles.pillTextActive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0a0a0a' },
  content: { padding: 16, gap: 8 },
  h: { color: '#8E8E93', fontSize: 13, fontWeight: '600', marginTop: 16, marginBottom: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  cell: {
    width: '31%',
    aspectRatio: 1,
    borderRadius: 16,
    backgroundColor: '#151515',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  orbBox: { width: 64, height: 64, alignItems: 'center', justifyContent: 'center' },
  caption: { color: '#6b6b6b', fontSize: 11 },
  inlineRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  inlineChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#151515',
    borderRadius: 999,
    paddingVertical: 6,
    paddingHorizontal: 10,
  },
  inlineLabel: { color: '#c7c7c7', fontSize: 14 },
  stage: {
    height: 200,
    borderRadius: 16,
    backgroundColor: '#151515',
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { color: '#8E8E93', fontSize: 12, marginTop: 12 },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: {
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: '#1c1c1e',
  },
  pillActive: { backgroundColor: '#f2f2f7' },
  pillText: { color: '#c7c7c7', fontSize: 13, textTransform: 'capitalize' },
  pillTextActive: { color: '#0a0a0a', fontWeight: '600' },
});
