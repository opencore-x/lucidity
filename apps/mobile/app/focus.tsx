import * as React from 'react';
import { View } from 'react-native';
import { uuidv7 } from 'uuidv7';
import { focusElapsed } from '@lucidity/shared';
import { useCardStudio, useStudioMutation } from '@/hooks/useCardStudio';
import { useTasks } from '@/hooks/useTasks';
import {
  StudioButton,
  StudioText,
  StudioScreen,
  StudioPanel,
  ui,
} from '@/components/card-studio/controls';

export default function FocusScreen() {
  const studio = useCardStudio();
  const write = useStudioMutation();
  const tasks = useTasks({ open: true, recent: true, limit: 30 });
  const [taskId, setTaskId] = React.useState<string | null>(null);
  const [minutes, setMinutes] = React.useState<25 | 50>(25);
  const [choosing, setChoosing] = React.useState(false);
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const active = studio.data?.focus.active;
  const remaining = active ? active.durationSeconds - focusElapsed(active, now) : minutes * 60;
  const expiredId = active && remaining <= 0 ? active.id : null;
  const { refetch } = studio;
  React.useEffect(() => {
    if (expiredId) void refetch();
  }, [expiredId, refetch]);
  const task = tasks.data?.find((item) => item.id === taskId);
  return (
    <StudioScreen title="Focus">
      <StudioText size={28} bold>
        One thing at a time.
      </StudioText>
      {studio.isError && (
        <StudioPanel>
          <StudioText muted>Showing your saved session. Reconnect to make changes.</StudioText>
          <StudioButton
            label="Try again"
            onPress={() => {
              void studio.refetch();
            }}
            secondary
          />
        </StudioPanel>
      )}
      <StudioPanel>
        <StudioText bold>
          {active?.taskTitle ?? task?.title ?? 'A little space to focus'}
        </StudioText>
        <StudioText size={64} style={{ textAlign: 'center', fontVariant: ['tabular-nums'] }}>
          {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, '0')}
        </StudioText>
        {active && !expiredId ? (
          <>
            <StudioText muted>
              {active.status === 'paused'
                ? 'Paused. Ready when you are.'
                : 'In progress. You can leave the app.'}
            </StudioText>
            <StudioButton
              label={active.status === 'paused' ? 'Resume session' : 'Pause session'}
              busy={write.pending}
              onPress={() =>
                write.mutate({
                  path: `/focus/${active.id}`,
                  method: 'PATCH',
                  body: { action: active.status === 'paused' ? 'resume' : 'pause' },
                })
              }
            />
            <StudioButton
              label="End session"
              secondary
              disabled={write.pending}
              onPress={() =>
                write.mutate({
                  path: `/focus/${active.id}`,
                  method: 'PATCH',
                  body: { action: 'end' },
                })
              }
            />
          </>
        ) : (
          <>
            <View style={ui.row}>
              {([25, 50] as const).map((value) => (
                <StudioButton
                  key={value}
                  label={`${value} min`}
                  secondary={value !== minutes}
                  onPress={() => setMinutes(value)}
                  style={{ flex: 1 }}
                />
              ))}
            </View>
            <StudioButton
              label={task ? 'Change task' : 'Choose a task · optional'}
              secondary
              onPress={() => setChoosing((value) => !value)}
            />
            <StudioButton
              label={`Start ${minutes} minutes`}
              disabled={!studio.data}
              busy={write.pending}
              onPress={() =>
                write.mutate({ path: '/focus', body: { id: uuidv7(), minutes, taskId } })
              }
            />
          </>
        )}
      </StudioPanel>
      {choosing && !active && (
        <StudioPanel>
          <StudioText bold>Recent open tasks</StudioText>
          <StudioButton
            label="Focus without a task"
            secondary
            onPress={() => {
              setTaskId(null);
              setChoosing(false);
            }}
          />
          {tasks.isPending && <StudioText muted>Loading tasks…</StudioText>}
          {tasks.isError && (
            <StudioButton
              label="Retry tasks"
              secondary
              onPress={() => {
                void tasks.refetch();
              }}
            />
          )}
          {tasks.data?.map((item) => (
            <StudioButton
              key={item.id}
              label={item.title}
              secondary={taskId !== item.id}
              onPress={() => {
                setTaskId(item.id);
                setChoosing(false);
              }}
            />
          ))}
        </StudioPanel>
      )}
      <StudioText size={13} muted>
        Focus sessions keep their own history. Choosing a task provides context; it doesn’t start
        the task’s separate time tracker.
      </StudioText>
      <StudioText size={20} bold>
        Recent sessions
      </StudioText>
      {!studio.data?.focus.history.length && (
        <StudioText muted>Your completed and ended sessions will appear here.</StudioText>
      )}
      {studio.data?.focus.history.map((session) => (
        <StudioPanel key={session.id}>
          <StudioText bold>{session.taskTitle ?? 'Focus session'}</StudioText>
          <StudioText muted>
            {Math.floor(session.elapsedSeconds / 60)} min ·{' '}
            {session.status === 'completed' ? 'Completed' : 'Ended early'}
          </StudioText>
          <StudioText size={13} muted>
            {new Date(session.startedAt).toLocaleString()}
          </StudioText>
        </StudioPanel>
      ))}
      {(studio.data?.focus.history.length ?? 0) >= 30 && (
        <StudioText size={13} muted>
          Showing your 30 most recent sessions.
        </StudioText>
      )}
    </StudioScreen>
  );
}
