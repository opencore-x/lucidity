import { useMemo } from 'react';
import { useRouter } from 'expo-router';
import { useTasks } from '@/hooks/useTasks';
import { todayCardStatement, type StyledCardStatement } from '@/lib/dashboardCards';
import type { CardAction } from '@/components/native/deck/cardTokens';

/** One query and the same wording on both platforms. */
export function useTodayCard(): { statement: string | StyledCardStatement; action: CardAction } {
  const router = useRouter();
  const todayEnd = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  }, []);
  const query = useTasks({ rootOnly: true, open: true, dueBefore: todayEnd });
  const failed = query.isError && !query.data;
  return {
    statement: query.data
      ? todayCardStatement(query.data, todayEnd)
      : failed
        ? 'Your day couldn’t load. Let’s try again.'
        : 'Getting your day together…',
    action: failed
      ? {
          label: 'Try again',
          onPress: () => {
            void query.refetch();
          },
        }
      : { label: 'Open today', onPress: () => router.push('/(tabs)/(dashboard)/today') },
  };
}
