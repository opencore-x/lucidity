import * as React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { CardShell, CARD_FG, CARD_FG_MUTED } from '../CardShell';
import { useTasks } from '@/hooks/useTasks';

const OVERDUE_RED = '#FF6B6B';

/**
 * Android twin of the Today card. Buckets are copied from the iOS file rather than shared,
 * which is deliberate duplication with a rule attached: they must match
 * `app/(tabs)/(dashboard)/today.tsx` exactly, or the card and the screen disagree about the
 * same day. If this arithmetic is ever changed, change it in all three places.
 */
export function TodayCard() {
  const todayEnd = React.useMemo(() => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    return end;
  }, []);

  const { data: tasks = [] } = useTasks({ rootOnly: true, open: true, dueBefore: todayEnd });

  const { dueToday, overdue } = React.useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let due = 0;
    let late = 0;
    for (const task of tasks) {
      if (task.status === 'completed' || !task.dueDate) continue;
      const d = new Date(task.dueDate);
      if (d >= todayEnd) continue;
      if (d < todayStart) late += 1;
      else due += 1;
    }
    return { dueToday: due, overdue: late };
  }, [tasks, todayEnd]);

  const clear = dueToday === 0 && overdue === 0;

  return (
    <CardShell icon="sun.max.fill" eyebrow="Today">
      {clear ? (
        <Text style={styles.clear}>Nothing due today.</Text>
      ) : (
        <View style={styles.stats}>
          <Stat value={dueToday} label="due today" color={CARD_FG} />
          {overdue > 0 ? <Stat value={overdue} label="overdue" color={OVERDUE_RED} /> : null}
        </View>
      )}
      <View style={styles.spacer} />
    </CardShell>
  );
}

function Stat({ value, label, color }: { value: number; label: string; color: string }) {
  return (
    <View>
      <Text style={[styles.statValue, { color }]}>{String(value)}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  clear: { color: CARD_FG_MUTED, fontSize: 17, fontWeight: '500' },
  stats: { flexDirection: 'row', gap: 28, alignSelf: 'stretch' },
  statValue: { fontSize: 34, fontWeight: '700' },
  statLabel: { color: CARD_FG_MUTED, fontSize: 13 },
  spacer: { flex: 1 },
});
