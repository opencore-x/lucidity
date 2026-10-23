import * as React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, { FadeIn, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useAiUsage } from '@/hooks/useAiUsage';
import { usageRows } from '@/lib/aiUsage';
import { FONTS } from '@/lib/fonts';
import { useUsageSheetStore } from '@/stores/usageSheetStore';
import { ThinkingOrb } from '@/components/native/thinking-orb';

export function UsageSheet() {
  const { isPresented, close } = useUsageSheetStore();
  const { sections, loading, refreshing, refresh, now } = useAiUsage(isPresented);
  const { colorScheme } = useColorScheme();
  const { width, height, fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const largeText = fontScale > 1.3;
  const reduced = useReducedMotion();
  const dark = colorScheme === 'dark';
  const color = dark ? '#F5F5F5' : '#202124';
  const muted = dark ? '#B6B6BE' : '#5F6368';
  const rows = sections.flatMap(s => usageRows(s, now));
  return (
    <Modal visible={isPresented} transparent animationType={reduced ? 'none' : 'slide'} onRequestClose={close}>
      <View style={styles.fill}>
        <Pressable style={styles.scrim} accessibilityLabel="Close usage" accessibilityRole="button" onPress={close} />
        <View accessibilityViewIsModal style={[styles.card, { backgroundColor: dark ? '#1D1D20' : '#FFFFFF',
          height: Math.min(height - insets.top - 24, Math.max(360, Math.min(width, 460)) * Math.min(fontScale, 1.5) + insets.bottom), paddingBottom: insets.bottom }]}>
          <View style={[styles.handle, { backgroundColor: dark ? '#636366' : '#C7C7CC' }]} />
          <View style={[styles.header, largeText && { flexDirection: 'column', alignItems: 'flex-start' }]}>
            <Text accessibilityRole="header" style={[styles.title, { color }, largeText && { flex: 0 }]}>Usage</Text>
            <Pressable testID="usage-refresh" accessibilityRole="button" disabled={refreshing} accessibilityState={{ disabled: refreshing }} onPress={refresh} style={styles.refresh}>
              <Text style={{ color: dark ? '#90BFFF' : '#005DC0', fontFamily: FONTS.medium, fontSize: 15, opacity: loading ? 0.4 : 1 }}>Refresh</Text>
            </Pressable>
          </View>
          {loading ? (
            <View style={styles.loading} accessibilityLiveRegion="polite">
              <ThinkingOrb state="searching" size={112} theme={colorScheme} paused={reduced || !isPresented} />
              <Text style={{ color: muted, fontFamily: FONTS.regular, fontSize: 15 }}>Checking usage…</Text>
            </View>
          ) : (
            <Animated.View entering={reduced ? undefined : FadeIn.duration(200)} style={{ flex: 1 }}>
              <ScrollView contentContainerStyle={styles.rows}>
                {rows.map(row => (
                  <View key={row.id} style={styles.row}>
                    <View style={[styles.rowHeader, largeText && { flexDirection: 'column', alignItems: 'flex-start' }]}>
                      <Text style={[styles.name, { color }, largeText && { flex: 0 }]}>{row.title}</Text>
                      <Text style={{ color: muted, fontFamily: FONTS.regular, fontSize: 14 }}>{row.percentage}</Text>
                    </View>
                    {row.progress !== null ? <View accessibilityRole="progressbar" accessibilityLabel={`${row.title} ${row.period}`} accessibilityValue={{ min: 0, max: 100, now: Math.round(row.progress * 100), text: row.percentage }}
                      style={[styles.track, { backgroundColor: dark ? '#3A3A3C' : '#E5E5EA' }]}>
                      <View style={[styles.bar, { width: `${row.progress * 100}%`, backgroundColor: dark ? '#D1D1D6' : '#48484A' }]} />
                    </View> : null}
                    <Text style={{ color: muted, fontFamily: FONTS.regular, fontSize: 12 }}>{row.period ? `${row.period} · ${row.detail}` : row.detail}</Text>
                  </View>
                ))}
              </ScrollView>
            </Animated.View>
          )}
        </View>
      </View>
    </Modal>
  );
}
const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.4)' },
  card: { borderTopLeftRadius: 28, borderTopRightRadius: 28, overflow: 'hidden' },
  handle: { width: 32, height: 4, borderRadius: 2, alignSelf: 'center', marginTop: 10 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 24, paddingTop: 4, paddingBottom: 12 },
  title: { flex: 1, fontFamily: FONTS.bold, fontSize: 24 },
  refresh: { minHeight: 48, minWidth: 48, justifyContent: 'center', alignItems: 'flex-end' },
  rows: { paddingHorizontal: 24, paddingBottom: 24, gap: 24 },
  row: { gap: 8 },
  rowHeader: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  name: { flex: 1, fontSize: 17, fontFamily: FONTS.semibold },
  track: { height: 5, borderRadius: 3, overflow: 'hidden' },
  bar: { height: '100%', borderRadius: 3 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 40, gap: 20 },
});
