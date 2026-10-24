import * as React from 'react';
import { StyleSheet, Text, View } from 'react-native';

const ERROR_RED = '#FF453A';
const MUTED_GRAY = '#8E8E93';

/**
 * Android twin of `LoadFailed`, and it matters more here than most twins do.
 *
 * The whole point of this component is that `data ?? []` turns a dropped connection into
 * "you have nothing", which on Today renders as "All caught up" and tells someone their
 * work is done when the server never answered. A twin that rendered nothing would restore
 * exactly the bug the original was written to kill, so this one carries real text.
 *
 * Shows the server's own sentence when there is one, same as iOS: the API answers
 * `{ error, code }` and apiClient surfaces that as the Error message.
 */
export function LoadFailed({ what, error }: { what: string; error: unknown }) {
  return (
    <View style={styles.root}>
      <Text style={styles.title}>{`Couldn’t load ${what}`}</Text>
      <Text style={styles.detail}>
        {error instanceof Error ? error.message : 'Pull down to try again.'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { width: '100%', alignItems: 'center', paddingVertical: 32, paddingHorizontal: 24, gap: 6 },
  title: { color: ERROR_RED, fontSize: 14, textAlign: 'center' },
  detail: { color: MUTED_GRAY, fontSize: 12, textAlign: 'center' },
});
