import { useRouter } from 'expo-router';
import { DEFAULT_CARD_PREFERENCES, type CardId } from '@lucidity/shared';
import { useCardStudio } from '@/hooks/useCardStudio';
import { useAttentionStore } from '@/stores/attentionStore';
import { CardInfoContext } from './CardInfoContext';
import type { DeckPage } from './types';
import { useAttentionPages } from './cards/AttentionCard';
import { TodayCard } from './cards/TodayCard';
import { GitHubCard } from './cards/GitHubCard';
import { StudioCard } from './cards/StudioCard';
import { HabitContributionCard } from './cards/HabitContributionCard';
import { GoalCard } from './cards/GoalCard';
import { useGoals } from '@/hooks/useGoals';

/** Expand hooks unconditionally, then apply account preferences to their results. */
export function useVisibleDeckPages(): DeckPage[] {
  const attention = useAttentionPages();
  const writtenAt = useAttentionStore((s) => s.writtenAt);
  const studio = useCardStudio();
  const goals = useGoals();
  const router = useRouter();
  const preferences = studio.data?.preferences ?? DEFAULT_CARD_PREFERENCES;
  const contributionPages = (studio.data?.habits ?? [])
    .filter((habit) => !habit.archived)
    .map((habit) => ({
      id: `habit-contributions:${habit.id}`,
      title: habit.name,
      render: () => <HabitContributionCard habitId={habit.id} />,
    }));
  const pages: Record<CardId, DeckPage[]> = {
    goals: goals.data?.goals.some((item) => item.goal.status !== 'archived')
      ? goals.data.goals
          .filter((item) => item.goal.status !== 'archived')
          .map((item) => ({
            id: `goals:${item.goal.id}`,
            title: item.goal.title,
            render: () => <GoalCard goalId={item.goal.id} />,
          }))
      : [{ id: 'goals', title: 'Goals', render: () => <GoalCard /> }],
    attention,
    today: [{ id: 'today', title: 'Today', render: () => <TodayCard /> }],
    github: [{ id: 'github', title: 'GitHub', render: () => <GitHubCard /> }],
    habits: [{ id: 'habits', title: 'Daily rhythm', render: () => <StudioCard id="habits" /> }],
    'habit-contributions': contributionPages.length
      ? contributionPages
      : [
          {
            id: 'habit-contributions',
            title: 'Habit contributions',
            render: () => <HabitContributionCard />,
          },
        ],
    focus: [{ id: 'focus', title: 'Focus', render: () => <StudioCard id="focus" /> }],
    'weekly-review': [
      {
        id: 'weekly-review',
        title: 'Week in view',
        render: () => <StudioCard id="weekly-review" />,
      },
    ],
  };
  if (!studio.hydrated) return [];
  return preferences.order.flatMap((id) =>
    pages[id].flatMap((page) => {
      const updateKey = id === 'attention' ? `${writtenAt}:${page.id}` : undefined;
      if (updateKey && preferences.dismissed.includes(updateKey)) return [];
      const openInfo = () =>
        router.push({
          pathname: '/card-info',
          params: { id, ...(updateKey ? { updateKey } : {}) },
        });
      return [
        {
          ...page,
          render: () => (
            <CardInfoContext.Provider value={openInfo}>{page.render()}</CardInfoContext.Provider>
          ),
        },
      ];
    })
  );
}
