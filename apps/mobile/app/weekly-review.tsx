import * as React from 'react';
import { View } from 'react-native';
import { useWeeklyReview } from '@/hooks/useCardStudio';
import { useAttentionCardAction } from '@/hooks/useAttentionCardAction';
import {
  StudioButton,
  StudioText,
  StudioScreen,
  StudioPanel,
  ui,
} from '@/components/card-studio/controls';

function CompletedTask({
  id,
  title,
  completedAt,
}: {
  id: string;
  title: string;
  completedAt: string;
}) {
  const action = useAttentionCardAction(id);
  return (
    <StudioPanel>
      <StudioText bold>{title}</StudioText>
      <StudioText muted size={13}>
        {new Date(completedAt).toLocaleDateString()}
      </StudioText>
      <StudioButton label="Open task" secondary busy={action.pending} onPress={action.onPress} />
    </StudioPanel>
  );
}
export default function WeeklyReviewScreen() {
  const [week, setWeek] = React.useState(0);
  const [offset, setOffset] = React.useState(0);
  const query = useWeeklyReview(week, offset);
  const review = query.data;
  return (
    <StudioScreen title="Week in view">
      <StudioText size={28} bold>
        A week of moving forward.
      </StudioText>
      <View style={ui.row}>
        <StudioButton
          label="Earlier week"
          secondary
          disabled={week <= -52}
          onPress={() => {
            setWeek((value) => value - 1);
            setOffset(0);
          }}
          style={{ flex: 1 }}
        />
        <StudioButton
          label="Later week"
          secondary
          disabled={week >= 0}
          onPress={() => {
            setWeek((value) => value + 1);
            setOffset(0);
          }}
          style={{ flex: 1 }}
        />
      </View>
      {query.isPending && <StudioText muted>Gathering your completed tasks…</StudioText>}
      {query.isError && (
        <StudioPanel>
          <StudioText muted>We couldn’t load this week.</StudioText>
          <StudioButton
            label="Try again"
            onPress={() => {
              void query.refetch();
            }}
          />
        </StudioPanel>
      )}
      {review && (
        <>
          <StudioPanel>
            <StudioText size={42} bold>
              {review.total} finished
            </StudioText>
            <StudioText muted>
              Week beginning {new Date(review.start + 'T12:00:00').toLocaleDateString()}
            </StudioText>
            {review.projects.map((project) => (
              <View
                key={project.id ?? 'personal'}
                style={[ui.row, { justifyContent: 'space-between' }]}>
                <StudioText>{project.name}</StudioText>
                <StudioText bold>{project.count}</StudioText>
              </View>
            ))}
          </StudioPanel>
          <StudioText size={13} muted>
            Tasks assigned to you, plus tasks you created without an assignee. Uses each task’s
            current completion date; reopened or repeated tasks may change this view.
          </StudioText>
          {!review.total && (
            <StudioText muted>
              No completed tasks in this week. A fresh start is always there.
            </StudioText>
          )}
          {review.tasks.map((task) => (
            <CompletedTask key={task.id} {...task} />
          ))}
          <View style={ui.row}>
            <StudioButton
              label="Previous tasks"
              secondary
              disabled={offset === 0}
              onPress={() => setOffset((value) => Math.max(0, value - 50))}
              style={{ flex: 1 }}
            />
            <StudioButton
              label="More tasks"
              secondary
              disabled={review.nextOffset === null}
              onPress={() => setOffset(review.nextOffset!)}
              style={{ flex: 1 }}
            />
          </View>
        </>
      )}
    </StudioScreen>
  );
}
