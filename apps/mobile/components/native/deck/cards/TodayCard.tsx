import * as React from 'react';
import { VStack, HStack, Text, Spacer } from '@expo/ui/swift-ui';
import { font, foregroundStyle, frame } from '@/lib/ui/modifiers';
import { CardShell, CARD_FG, CARD_FG_MUTED } from '../CardShell';
import { useTasks } from '@/hooks/useTasks';

const OVERDUE_RED = '#FF6B6B';

/**
 * Today at a glance — how much is actually on the hook right now (#320).
 *
 * The second card mostly so the Deck pages against something real on day one, but it earns its
 * place: the count you want on unlock is "how much is due and how much have I already blown".
 * Buckets match the Today screen (`app/(tabs)/(dashboard)/today.tsx`) exactly — due-before-end-of-
 * today, split at start-of-today — so the numbers here and there can never disagree. They ask for
 * the same scope, so on the Today horizon the two share one cache entry and one request.
 */
export function TodayCard() {
  // Midnight-anchored so the value is stable all day and the query key with it.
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
        <Text modifiers={[font({ size: 17, weight: 'medium' }), foregroundStyle(CARD_FG_MUTED)]}>
          Nothing due today.
        </Text>
      ) : (
        <HStack spacing={28} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
          <Stat value={dueToday} label="due today" color={CARD_FG} />
          {overdue > 0 ? <Stat value={overdue} label="overdue" color={OVERDUE_RED} /> : null}
        </HStack>
      )}
      <Spacer />
    </CardShell>
  );
}

function Stat({ value, label, color }: { value: number; label: string; color: string }) {
  return (
    <VStack alignment="leading" spacing={0}>
      <Text modifiers={[font({ size: 34, weight: 'bold' }), foregroundStyle(color)]}>
        {String(value)}
      </Text>
      <Text modifiers={[font({ size: 13 }), foregroundStyle(CARD_FG_MUTED)]}>{label}</Text>
    </VStack>
  );
}
