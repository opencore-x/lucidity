import * as React from 'react';
import { View, TextInput, Pressable, ScrollView } from 'react-native';
import { Check, ChevronLeft, ChevronRight } from 'lucide-react-native';
import { shiftStudioDate, studioLocalDate, type StudioHabit } from '@lucidity/shared';
import { useCardStudio, useStudioMutation } from '@/hooks/useCardStudio';
import { useCardColors } from '@/components/native/deck/useCardColors';
import {
  StudioButton,
  StudioText,
  StudioScreen,
  StudioPanel,
  ui,
} from '@/components/card-studio/controls';

export default function HabitsScreen() {
  const studio = useCardStudio();
  const write = useStudioMutation();
  const colors = useCardColors();
  const scroll = React.useRef<ScrollView>(null);
  const [name, setName] = React.useState('');
  const [goal, setGoal] = React.useState('');
  const [editing, setEditing] = React.useState<string | null>(null);
  const [daysAgo, setDaysAgo] = React.useState(0);
  const today = studioLocalDate(new Date(), studio.timeZone);
  const day = shiftStudioDate(today, -daysAgo);
  const habits = studio.data?.habits ?? [];
  const clear = () => {
    setName('');
    setGoal('');
    setEditing(null);
  };
  const save = async () => {
    try {
      await write.mutateAsync({
        path: editing ? `/habits/${editing}` : '/habits',
        method: editing ? 'PATCH' : 'POST',
        body: { name, goal },
      });
      clear();
    } catch {
      /* Keep the draft to retry. */
    }
  };
  const patch = (habit: StudioHabit, archived: boolean) =>
    write.mutate({ path: `/habits/${habit.id}`, method: 'PATCH', body: { archived } });
  return (
    <StudioScreen title="Daily rhythm" scrollRef={scroll}>
      <StudioText size={28} bold>
        Small things, done often.
      </StudioText>
      {studio.isError && (
        <StudioPanel>
          <StudioText muted>Showing any saved habits. Reconnect to update them.</StudioText>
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
        <StudioText size={20} bold>
          {editing ? 'Edit habit' : 'Create a habit'}
        </StudioText>
        <TextInput
          accessibilityLabel="Habit name"
          placeholder="Make time to read"
          placeholderTextColor={colors.faint}
          value={name}
          onChangeText={setName}
          maxLength={80}
          style={[ui.input, { color: colors.foreground, borderColor: colors.dot }]}
        />
        <TextInput
          accessibilityLabel="Daily goal"
          placeholder="20 minutes · optional"
          placeholderTextColor={colors.faint}
          value={goal}
          onChangeText={setGoal}
          maxLength={80}
          style={[ui.input, { color: colors.foreground, borderColor: colors.dot }]}
        />
        <StudioButton
          label={editing ? 'Save habit' : 'Add habit'}
          disabled={!name.trim() || !studio.data}
          busy={write.pending}
          onPress={() => {
            void save();
          }}
        />
        {editing && <StudioButton label="Cancel editing" secondary onPress={clear} />}
      </StudioPanel>
      <View style={[ui.row, { justifyContent: 'space-between' }]}>
        <StudioButton
          secondary
          accessibilityLabel="Previous day"
          disabled={daysAgo >= 89}
          onPress={() => setDaysAgo((value) => value + 1)}
          style={{ paddingHorizontal: 12 }}>
          <ChevronLeft size={22} color={colors.foreground} />
        </StudioButton>
        <StudioText bold>
          {daysAgo === 0
            ? 'Today'
            : new Date(day + 'T12:00:00').toLocaleDateString(undefined, {
                month: 'short',
                day: 'numeric',
              })}
        </StudioText>
        <StudioButton
          secondary
          accessibilityLabel="Next day"
          disabled={!daysAgo}
          onPress={() => setDaysAgo((value) => value - 1)}
          style={{ paddingHorizontal: 12 }}>
          <ChevronRight size={22} color={colors.foreground} />
        </StudioButton>
      </View>
      {!habits.filter((habit) => !habit.archived).length && (
        <StudioText muted>
          {studio.isPending ? 'Loading your habits…' : 'Your first habit is a good place to start.'}
        </StudioText>
      )}
      {habits
        .filter((habit) => !habit.archived)
        .map((habit) => (
          <StudioPanel key={habit.id}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: habit.days.includes(day), disabled: write.pending }}
              accessibilityLabel={`${habit.name}, ${day}`}
              disabled={write.pending}
              onPress={() =>
                write.mutate({
                  path: `/habits/${habit.id}/check-in`,
                  method: 'PUT',
                  body: { day, timeZone: studio.timeZone, checked: !habit.days.includes(day) },
                })
              }
              style={[ui.row, { minHeight: 52 }]}>
              <View style={{ flex: 1, gap: 6 }}>
                <StudioText size={20} bold>
                  {habit.name}
                </StudioText>
                {!!habit.goal && <StudioText muted>{habit.goal}</StudioText>}
              </View>
              <View
                style={{
                  height: 30,
                  width: 30,
                  borderWidth: 1,
                  borderColor: colors.faint,
                  borderRadius: 15,
                  backgroundColor: habit.days.includes(day) ? colors.foreground : 'transparent',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                {habit.days.includes(day) && <Check size={20} color={colors.background} />}
              </View>
            </Pressable>
            <StudioText size={13} muted>
              {habit.days.length} check-ins in the last 90 days
            </StudioText>
            <View style={ui.row}>
              <StudioButton
                label="Edit"
                secondary
                onPress={() => {
                  setEditing(habit.id);
                  setName(habit.name);
                  setGoal(habit.goal);
                  scroll.current?.scrollTo({ y: 0, animated: true });
                }}
              />
              <StudioButton
                label="Archive"
                secondary
                disabled={write.pending}
                onPress={() => patch(habit, true)}
              />
            </View>
          </StudioPanel>
        ))}
      {habits.some((habit) => habit.archived) && (
        <StudioText size={18} bold>
          Archived · history kept
        </StudioText>
      )}
      {habits
        .filter((habit) => habit.archived)
        .map((habit) => (
          <StudioPanel key={habit.id}>
            <StudioText bold>{habit.name}</StudioText>
            <StudioText size={13} muted>
              {habit.days.length} check-ins in the last 90 days
            </StudioText>
            <StudioButton
              label="Restore habit"
              secondary
              disabled={write.pending}
              onPress={() => patch(habit, false)}
            />
          </StudioPanel>
        ))}
    </StudioScreen>
  );
}
