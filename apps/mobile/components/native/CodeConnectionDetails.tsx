import { StyleSheet, Text, View } from 'react-native';
import type { CodeConnectionDetail } from '@lucidity/shared';
import { COLORS } from '@/lib/theme';

export function CodeConnectionDetails({ rows, scheme }: {
  rows: readonly CodeConnectionDetail[];
  scheme: 'dark' | 'light';
}) {
  const colors = COLORS[scheme];
  return <View style={[styles.details, { borderBottomColor: colors.border }]}>
    {rows.map(({ label, value }) => (
      <View key={label} style={styles.row} accessible accessibilityLabel={`${label}, ${value}`}>
        <Text style={[styles.label, { color: colors.mutedForeground }]}>{label}</Text>
        <Text style={[styles.value, { color: colors.foreground }]}>{value}</Text>
      </View>
    ))}
  </View>;
}

export function CodeConnectionHeadline({ verdict, scheme }: {
  verdict: { text: string; color: string };
  scheme: 'dark' | 'light';
}) {
  return <View style={styles.headline} accessibilityLabel={verdict.text}>
    <View style={[styles.dot, { backgroundColor: verdict.color }]} />
    <Text style={[styles.headlineText, { color: COLORS[scheme].foreground }]}>{verdict.text}</Text>
  </View>;
}

const styles = StyleSheet.create({
  details: { gap: 9, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'baseline', gap: 12 },
  label: { fontSize: 14, flex: 2 },
  value: { fontSize: 14, flex: 3, textAlign: 'right' },
  headline: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  headlineText: { flex: 1, fontSize: 14, fontWeight: '600' },
});
