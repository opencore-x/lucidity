import * as React from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import {
  StudioButton,
  StudioPanel,
  StudioScreen,
  StudioText,
} from '@/components/card-studio/controls';
import { useGoals } from '@/hooks/useGoals';
import { goalTimeLabel } from '@/lib/goals';

const GROUPS = [
  { status: 'active', label: 'Active' },
  { status: 'paused', label: 'Paused' },
  { status: 'completed', label: 'Completed' },
  { status: 'archived', label: 'Archived' },
] as const;

export function GoalsScreen() {
  const router = useRouter();
  const query = useGoals();
  const goals = query.data?.goals;

  return (
    <StudioScreen title="Goals">
      <StudioButton label="Create a goal" onPress={() => router.push('/goal')} />
      {query.isPending && <StudioText muted>Loading goals…</StudioText>}
      {query.isError && (
        <StudioPanel>
          <StudioText muted>
            {goals
              ? 'Showing your last loaded goals. Reconnect to refresh.'
              : 'Your goals could not load. Please try again.'}
          </StudioText>
          <StudioButton
            label="Try again"
            secondary
            busy={query.isFetching}
            onPress={() => void query.refetch()}
          />
        </StudioPanel>
      )}
      {query.isSuccess && goals?.length === 0 && (
        <StudioText muted>Create a goal to bring related tasks and projects together.</StudioText>
      )}
      {GROUPS.map(({ status, label }) => {
        const group = goals?.filter(({ goal }) => goal.status === status);
        if (!group?.length) return null;
        return (
          <View key={status} style={{ gap: 12 }}>
            <StudioText size={20} bold>{label}</StudioText>
            <StudioPanel>
              {group.map(({ goal, links }) => {
                const tasks = links.filter(
                  (link) => link.kind === 'task' && link.state === 'active',
                ).length;
                return (
                  <StudioButton
                    key={goal.id}
                    secondary
                    accessibilityLabel={`${goal.title}, ${tasks} linked ${tasks === 1 ? 'task' : 'tasks'}`}
                    onPress={() => router.push({
                      pathname: '/goal', params: { id: goal.id, section: 'links' },
                    })}
                    style={{ justifyContent: 'flex-start', paddingHorizontal: 0 }}>
                    <View style={{ flex: 1, gap: 4 }}>
                      <StudioText bold>{goal.title}</StudioText>
                      <StudioText muted size={13}>
                        {`${goalTimeLabel(goal.timeframe)} · ${tasks} linked ${tasks === 1 ? 'task' : 'tasks'}`}
                      </StudioText>
                    </View>
                  </StudioButton>
                );
              })}
            </StudioPanel>
          </View>
        );
      })}
    </StudioScreen>
  );
}
