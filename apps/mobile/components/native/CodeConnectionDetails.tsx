import { StyleSheet, Text, View } from 'react-native';
import { codeConnectionDetails, type CodeConnectionInput } from '@lucidity/shared';
import { COLORS } from '@/lib/theme';

export function CodeConnectionDetails({ input, scheme, now }: {
  input: CodeConnectionInput;
  scheme: 'dark' | 'light';
  now: number;
}) {
  const colors = COLORS[scheme];
  return <View style={[styles.details, { borderBottomColor: colors.border }]}>
    {codeConnectionDetails(input, now).map(({ label, value }) => (
      <View key={label} style={styles.row} accessible accessibilityLabel={`${label}, ${value}`}>
        <Text style={[styles.label, { color: colors.mutedForeground }]}>{label}</Text>
        <Text style={[styles.value, { color: colors.foreground }]}>{value}</Text>
      </View>
    ))}
  </View>;
}

const styles = StyleSheet.create({
  details: { gap: 9, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, marginBottom: 12 },
  row: { flexDirection: 'row', alignItems: 'baseline', gap: 12 },
  label: { fontSize: 14, flex: 2 },
  value: { fontSize: 14, flex: 3, textAlign: 'right' },
});
