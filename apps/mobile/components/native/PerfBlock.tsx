import * as React from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { perf, perfLines, type PerfReading } from '@/lib/perfMeter';

const MUTED = '#8E8E93';
// Android has no Menlo and falls back to the default sans, so the value column stops lining up.
const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' });

/**
 * The stutter meter's reading inside the Room health sheet (#504). Plain React Native, so both
 * platforms' sheets use this one file. Reset before a measurement: type, scroll or let a reply
 * stream for half a minute, then read it or send diagnostics.
 */
export function PerfBlock({ reading, fg, accent }: { reading: PerfReading; fg: string; accent: string }) {
  return (
    <View style={{ marginBottom: 10 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 3 }}>
        <Text style={{ color: fg, fontSize: 13, fontWeight: '600' }}>Performance</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Reset the performance meter"
          hitSlop={12}
          onPress={() => perf.reset()}>
          <Text style={{ color: accent, fontSize: 13 }}>Reset</Text>
        </Pressable>
      </View>
      {perfLines(reading).map(([label, value]) => (
        <View key={label} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 }}>
          <Text style={{ color: MUTED, fontSize: 13 }}>{label}</Text>
          <Text style={{ color: fg, fontSize: 13, fontFamily: MONO, maxWidth: '62%', textAlign: 'right' }}>
            {value}
          </Text>
        </View>
      ))}
    </View>
  );
}
