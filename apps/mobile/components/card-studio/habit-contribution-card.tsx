import * as React from 'react';
import {
  ActivityIndicator,
  AppState,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { useRouter } from 'expo-router';
import { Check, FlipHorizontal2, Info, Plus, Undo2 } from 'lucide-react-native';
import {
  HABIT_COLORS,
  HabitColorSchema,
  buildHabitHistory,
  habitContributionSummary,
  habitContributionWeeks,
  shiftStudioDate,
  studioLocalDate,
  type CardStyle,
  type HabitColor,
  type StudioHabit,
} from '@lucidity/shared';
import { useCardStudio, useStudioMutation } from '@/hooks/useCardStudio';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useCardInfo } from '@/components/native/deck/CardInfoContext';
import { FONTS } from '@/lib/fonts';
import { FlippableCard, useCardFlip } from './flippable-card';

type Draft = { name: string; goal: string; color: HabitColor };
const habitDraft = (habit: StudioHabit): Draft => ({
  name: habit.name,
  goal: habit.goal,
  color: habit.color ?? 'green',
});
const sameDraft = (a: Draft, b: Draft) =>
  a.name === b.name && a.goal === b.goal && a.color === b.color;
function useToday(timeZone: string) {
  const [today, setToday] = React.useState(() => studioLocalDate(new Date(), timeZone));
  React.useEffect(() => {
    const update = () => setToday(studioLocalDate(new Date(), timeZone));
    update();
    const timer = setInterval(update, 30_000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') update();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [timeZone]);
  return today;
}
function useHabitPalette(color: HabitColor) {
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const swatch = HABIT_COLORS[color];
  return {
    dark,
    background: dark ? '#1D211E' : '#FDFCF8',
    border: dark ? '#394139' : '#E4E6DF',
    foreground: dark ? '#F1F3EC' : '#272B27',
    muted: dark ? '#B2BCB0' : '#656A63',
    field: dark ? '#2B332C' : '#F0F2EC',
    unlogged: dark ? '#485247' : '#DADED6',
    unavailable: dark ? '#2B312A' : '#F0F1EB',
    accent: dark ? swatch.dark : swatch.light,
    tint: dark ? swatch.darkSurface : swatch.lightSurface,
    onAccent: dark ? '#17221A' : '#FFFFFF',
  };
}
type Palette = ReturnType<typeof useHabitPalette>;
function Copy({
  children,
  palette,
  size = 13,
  bold,
  muted,
  style,
  ...props
}: React.ComponentProps<typeof Text> & {
  palette: Palette;
  size?: number;
  bold?: boolean;
  muted?: boolean;
}) {
  return (
    <Text
      {...props}
      style={[
        {
          fontFamily: bold ? FONTS.semibold : FONTS.regular,
          color: muted ? palette.muted : palette.foreground,
          fontSize: size,
        },
        style,
      ]}>
      {children}
    </Text>
  );
}
function IconButton({
  label,
  disabled,
  onPress,
  children,
}: {
  label: string;
  disabled?: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.iconButton,
        { opacity: disabled ? 0.35 : pressed ? 0.55 : 1 },
      ]}>
      {children}
    </Pressable>
  );
}
function Footer({
  palette,
  label,
  busy,
  disabled,
  onPress,
  editing,
  onFlip,
  flipDisabled,
  onInfo,
  checked,
}: {
  palette: Palette;
  label: string;
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
  editing?: boolean;
  onFlip?: () => void;
  flipDisabled?: boolean;
  onInfo: () => void;
  checked?: boolean;
}) {
  const ink = checked && !editing ? palette.accent : palette.onAccent;
  const { fontScale } = useWindowDimensions();
  const compactLabel = editing
    ? 'Save'
    : checked
      ? 'Undo'
      : label === 'Log today'
        ? 'Log'
        : label === 'Create a habit'
          ? 'Create'
          : label;
  return (
    <View style={styles.footer}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: !!disabled, busy: !!busy }}
        disabled={disabled || busy}
        onPress={onPress}
        style={({ pressed }) => [
          styles.primary,
          {
            backgroundColor: checked && !editing ? palette.tint : palette.accent,
            opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
          },
        ]}>
        {busy ? (
          <ActivityIndicator color={ink} />
        ) : (
          <>
            <Copy
              palette={palette}
              size={14}
              bold
              style={{ color: ink, flexShrink: 1, textAlign: 'center' }}>
              {fontScale > 1.5 ? compactLabel : label}
            </Copy>
            {!editing &&
              (checked ? <Undo2 size={16} color={ink} /> : <Plus size={16} color={ink} />)}
          </>
        )}
      </Pressable>
      {onFlip && (
        <IconButton
          label={editing ? 'Show habit contributions' : 'Edit this habit'}
          disabled={flipDisabled || busy}
          onPress={() => {
            Keyboard.dismiss();
            onFlip();
          }}>
          <FlipHorizontal2 size={20} color={palette.muted} />
        </IconButton>
      )}
      <IconButton label="About habit contributions" onPress={onInfo}>
        <Info size={20} color={palette.muted} />
      </IconButton>
    </View>
  );
}

function ContributionGraph({
  habit,
  today,
  start,
  palette,
}: {
  habit: StudioHabit;
  today: string;
  start: string;
  palette: Palette;
}) {
  const days = habit.history?.days ?? habit.days;
  const weeks = habitContributionWeeks(days, today, start);
  const logged = weeks.flat().filter((cell) => cell.state === 'logged').length;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`Last 13 weeks, ${logged} days logged. Columns are weeks, Monday to Sunday. Today is outlined. Days before this habit and future days are unavailable. Open Info to edit dated check-ins.`}
      style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', marginLeft: 24, height: 18 }}>
        {weeks.map((week, index) => {
          const first =
            week.find((cell) => cell.day.endsWith('-01'))?.day ??
            (index === 0 &&
            !weeks.slice(1, 3).some((next) => next.some((cell) => cell.day.endsWith('-01')))
              ? week[0]!.day
              : undefined);
          return (
            <View key={week[0]!.day} style={{ flex: 1 }}>
              {first && index < 12 && (
                <Copy
                  palette={palette}
                  muted
                  size={10}
                  allowFontScaling={false}
                  style={{ position: 'absolute', width: 42 }}>
                  {new Date(first + 'T12:00:00Z').toLocaleDateString(undefined, {
                    month: 'short',
                    timeZone: 'UTC',
                  })}
                </Copy>
              )}
            </View>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ width: 16, gap: 2 }}>
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((day, row) => (
            <Copy
              key={row}
              palette={palette}
              muted
              size={9}
              allowFontScaling={false}
              style={{ height: 14, lineHeight: 14 }}>
              {day}
            </Copy>
          ))}
        </View>
        {weeks.map((week) => (
          <View key={week[0]!.day} style={{ flex: 1, gap: 2 }}>
            {week.map((cell) => (
              <View
                key={cell.day}
                style={{
                  height: 14,
                  width: '100%',
                  maxWidth: 14,
                  borderRadius: 2,
                  backgroundColor:
                    cell.state === 'logged'
                      ? palette.accent
                      : cell.state === 'unlogged'
                        ? palette.unlogged
                        : palette.unavailable,
                  borderWidth: cell.today ? 1.5 : 0,
                  borderColor: palette.foreground,
                }}
              />
            ))}
          </View>
        ))}
      </View>
    </View>
  );
}

function HabitEditor({
  draft,
  onDraft,
  palette,
  disabled,
}: {
  draft: Draft;
  onDraft: (draft: Draft) => void;
  palette: Palette;
  disabled?: boolean;
}) {
  return (
    <View style={{ gap: 16 }}>
      <Copy palette={palette} size={24} bold>
        Edit habit
      </Copy>
      <View style={{ gap: 8 }}>
        <Copy palette={palette} size={12} muted>
          Habit name
        </Copy>
        <TextInput
          accessibilityLabel="Habit name"
          value={draft.name}
          onChangeText={(name) => onDraft({ ...draft, name })}
          maxLength={80}
          editable={!disabled}
          returnKeyType="done"
          multiline
          submitBehavior="blurAndSubmit"
          style={[styles.input, { backgroundColor: palette.field, color: palette.foreground }]}
        />
      </View>
      <View style={{ gap: 8 }}>
        <Copy palette={palette} size={12} muted>
          Goal · Optional
        </Copy>
        <TextInput
          accessibilityLabel="Goal, optional"
          placeholder="A little, every day."
          placeholderTextColor={palette.muted}
          value={draft.goal}
          onChangeText={(goal) => onDraft({ ...draft, goal })}
          maxLength={80}
          editable={!disabled}
          returnKeyType="done"
          multiline
          submitBehavior="blurAndSubmit"
          style={[styles.input, { backgroundColor: palette.field, color: palette.foreground }]}
        />
      </View>
      <View style={{ gap: 4 }}>
        <Copy palette={palette} size={12} muted>
          Graph colour · {HABIT_COLORS[draft.color].label}
        </Copy>
        <View
          style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 2 }}
          accessibilityRole="radiogroup">
          {HabitColorSchema.options.map((color) => (
            <Pressable
              key={color}
              accessibilityRole="radio"
              accessibilityLabel={HABIT_COLORS[color].label}
              accessibilityState={{ checked: draft.color === color, disabled: !!disabled }}
              disabled={disabled}
              onPress={() => onDraft({ ...draft, color })}
              style={styles.iconButton}>
              <View
                style={{
                  padding: 3,
                  borderRadius: 22,
                  borderWidth: 2,
                  borderColor: draft.color === color ? palette.foreground : 'transparent',
                }}>
                <View
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 14,
                    backgroundColor: HABIT_COLORS[color][palette.dark ? 'dark' : 'light'],
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}>
                  {draft.color === color && <Check size={16} color={palette.onAccent} />}
                </View>
              </View>
            </Pressable>
          ))}
        </View>
        <Copy palette={palette} size={12} muted>
          A colour is chosen for each new habit. Change it whenever you like.
        </Copy>
      </View>
    </View>
  );
}

/** Shared RN surface; native hosts supply the same 3:4 frame on iOS and Android. */
function HabitFace({
  habit,
  today,
  timeZone,
  variant,
  draft,
  onDraft,
  onSave,
  onCheck,
  onInfo,
  busy,
  preview,
  onFlip,
  flipDisabled,
  status,
}: {
  habit: StudioHabit;
  today: string;
  timeZone: string;
  variant: CardStyle;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  onSave: () => Promise<void>;
  onCheck: () => void;
  onInfo: () => void;
  busy?: boolean;
  preview?: boolean;
  onFlip?: () => void;
  flipDisabled?: boolean;
  status?: string;
}) {
  const editing = variant === 'act';
  const palette = useHabitPalette(editing ? draft.color : (habit.color ?? 'green'));
  const summary = habitContributionSummary(habit, today, timeZone);
  const checked = habit.days.includes(today);
  const formatDate = (date: string) =>
    new Date(date + 'T12:00:00Z').toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  return (
    <View
      testID={`habit-contribution-${editing ? 'edit' : 'graph'}`}
      style={[styles.card, { backgroundColor: palette.background, borderColor: palette.border }]}>
      <ScrollView
        testID="habit-card-content"
        key={variant}
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 8, paddingBottom: 2 }}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}>
        {editing ? (
          <HabitEditor draft={draft} onDraft={onDraft} palette={palette} disabled={busy} />
        ) : (
          <>
            <View style={{ gap: 8, minHeight: 64 }}>
              <Copy palette={palette} size={23} bold accessibilityRole="header">
                {habit.name}
              </Copy>
              <Copy palette={palette} muted>
                {habit.goal || 'A little, every day.'}
              </Copy>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <Copy
                palette={palette}
                size={42}
                bold
                selectable
                style={{ fontVariant: ['tabular-nums'] }}>
                {summary?.total ?? '—'}
              </Copy>
              <View style={{ flex: 1, gap: 3 }}>
                <Copy palette={palette} size={14}>
                  total repetitions
                </Copy>
                <Copy palette={palette} size={10} muted>
                  {summary
                    ? `Since ${formatDate(summary.start)} · ${summary.eligibleDays} ${summary.eligibleDays === 1 ? 'day' : 'days'}`
                    : 'Connect to load full history'}
                </Copy>
              </View>
            </View>
            <ContributionGraph
              habit={habit}
              today={today}
              start={summary?.start ?? studioLocalDate(new Date(habit.createdAt), timeZone)}
              palette={palette}
            />
            <View style={{ flexDirection: 'row', gap: 14, flexWrap: 'wrap' }}>
              {(
                [
                  ['Logged', palette.accent],
                  ['Not logged', palette.unlogged],
                  ['Today', 'transparent'],
                ] as const
              ).map(([label, fill]) => (
                <View key={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <View
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 1,
                      backgroundColor: fill,
                      borderWidth: label === 'Today' ? 1 : 0,
                      borderColor: palette.foreground,
                    }}
                  />
                  <Copy palette={palette} size={10} muted>
                    {label}
                  </Copy>
                </View>
              ))}
            </View>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1, gap: 3 }}>
                <Copy palette={palette} size={23} bold selectable>
                  {summary ? `${summary.completion}%` : '—'}
                </Copy>
                <Copy palette={palette} size={12} muted>
                  Completion rate
                </Copy>
              </View>
              <View style={{ flex: 1, gap: 3 }}>
                <Copy palette={palette} size={23} bold selectable>
                  {summary ? `${summary.longest} ${summary.longest === 1 ? 'day' : 'days'}` : '—'}
                </Copy>
                <Copy palette={palette} size={12} muted>
                  Longest daily streak
                </Copy>
              </View>
            </View>
          </>
        )}
        {(preview || status) && (
          <Copy palette={palette} size={11} muted accessibilityLiveRegion="polite">
            {preview ? 'Preview · example data' : status}
          </Copy>
        )}
      </ScrollView>
      <Footer
        palette={palette}
        label={editing ? 'Save changes' : checked ? 'Undo today' : 'Log today'}
        busy={busy}
        disabled={editing && !draft.name.trim()}
        editing={editing}
        checked={checked}
        onFlip={onFlip}
        flipDisabled={flipDisabled}
        onInfo={onInfo}
        onPress={() => {
          if (editing) {
            Keyboard.dismiss();
            void onSave()
              .then(onFlip)
              .catch(() => {});
          } else onCheck();
        }}
      />
    </View>
  );
}

function LiveFace(props: Omit<React.ComponentProps<typeof HabitFace>, 'onFlip' | 'flipDisabled'>) {
  const flip = useCardFlip();
  return <HabitFace {...props} onFlip={flip?.flip} flipDisabled={flip?.disabled} />;
}

function ExistingHabit({ habit }: { habit: StudioHabit }) {
  const studio = useCardStudio();
  const today = useToday(studio.timeZone);
  const write = useStudioMutation();
  const info = useCardInfo();
  const router = useRouter();
  // Keep the draft above the two faces so flipping and paging never discard unsaved edits.
  const [base, setBase] = React.useState(() => habitDraft(habit));
  const [draft, setDraft] = React.useState(base);
  const latest = habitDraft(habit);
  const dirty = !sameDraft(draft, base);
  if (!dirty && !sameDraft(base, latest)) {
    setBase(latest);
    setDraft(latest);
  } // Check-ins do not reset the editor; clean drafts follow edits on another device.
  const save = async () => {
    if (!draft.name.trim() || write.pending) return;
    const changes = Object.fromEntries(
      (['name', 'goal', 'color'] as const)
        .filter((key) => draft[key] !== base[key])
        .map((key) => [key, draft[key]])
    );
    if (Object.keys(changes).length)
      await write.mutateAsync({ path: `/habits/${habit.id}`, method: 'PATCH', body: changes });
    const saved = { ...latest, ...changes } as Draft;
    setBase(saved);
    setDraft(saved);
  };
  const failure = studio.syncState.failures.some(
    (op) => op.command.type === 'check-in' && op.command.habitId === habit.id
  );
  const pending = studio.syncState.pending > 0;
  return (
    <FlippableCard id="habit-contributions" instanceId={`habit-contributions:${habit.id}`}>
      {(variant) => (
        <LiveFace
          habit={habit}
          today={today}
          timeZone={studio.timeZone}
          variant={variant}
          draft={draft}
          onDraft={setDraft}
          onSave={save}
          busy={write.pending}
          onCheck={() =>
            write.mutate({
              path: `/habits/${habit.id}/check-in`,
              method: 'PUT',
              body: { day: today, checked: !habit.days.includes(today), timeZone: studio.timeZone },
            })
          }
          onInfo={
            info ??
            (() => router.push({ pathname: '/card-info', params: { id: 'habit-contributions' } }))
          }
          status={
            failure || studio.syncState.storageError
              ? 'Couldn’t save this check-in. Open Info to retry.'
              : pending && studio.syncState.offline
                ? 'Saved on this device · waiting to sync'
                : studio.isError
                  ? 'Showing saved history · reconnect to refresh'
                  : undefined
          }
        />
      )}
    </FlippableCard>
  );
}

export function HabitContributionCard({ habitId }: { habitId?: string }) {
  const studio = useCardStudio();
  const router = useRouter();
  const info = useCardInfo();
  const palette = useHabitPalette('green');
  const habit = studio.data?.habits.find((item) => item.id === habitId && !item.archived);
  if (habit) return <ExistingHabit key={habit.id} habit={habit} />;
  const loading = !studio.data && !studio.isError;
  const failed = !studio.data && studio.isError;
  return (
    <View
      style={[styles.card, { backgroundColor: palette.background, borderColor: palette.border }]}>
      <ScrollView
        contentContainerStyle={{ gap: 16 }}
        style={{ flex: 1 }}
        contentInsetAdjustmentBehavior="never">
        <Copy palette={palette} size={12} muted>
          HABIT CONTRIBUTIONS
        </Copy>
        <Copy palette={palette} size={30} bold>
          {loading ? 'Getting your habits…' : failed ? 'Let’s try that again.' : 'A little, often.'}
        </Copy>
        <Copy palette={palette} size={16} muted>
          {loading
            ? 'Your record will appear here.'
            : failed
              ? 'Your habits couldn’t load. Reconnect and try again.'
              : 'Create one small habit. Each day you log becomes part of your story.'}
        </Copy>
        {!loading && !failed && (
          <Copy palette={palette} muted>
            One card per habit, with a colour chosen for you. Your Daily rhythm habits are shared
            here.
          </Copy>
        )}
      </ScrollView>
      <Footer
        palette={palette}
        label={failed ? 'Try again' : 'Create a habit'}
        busy={loading}
        onPress={() => (failed ? void studio.refetch() : router.push('/habits'))}
        onInfo={
          info ??
          (() => router.push({ pathname: '/card-info', params: { id: 'habit-contributions' } }))
        }
      />
    </View>
  );
}

export function useHabitContributionPreview() {
  const today = '2026-09-20';
  const [habit, setHabit] = React.useState<StudioHabit>(() => {
    const days = Array.from({ length: 82 }, (_, i) => shiftStudioDate('2026-07-01', i)).filter(
      (_, i) => i % 9 !== 0 && i % 10 !== 0
    );
    return {
      id: 'preview-habit',
      name: 'Guitar practice',
      goal: 'Make time for a little music.',
      color: 'green',
      archived: false,
      createdAt: '2026-07-01T12:00:00Z',
      updatedAt: '2026-07-01T12:00:00Z',
      days,
      history: buildHabitHistory(days, today),
    };
  });
  const [draft, setDraft] = React.useState(() => habitDraft(habit));
  return { today, habit, setHabit, draft, setDraft };
}

export function HabitContributionPreview({
  variant,
  onFlip,
  state,
}: {
  variant: CardStyle;
  onFlip?: () => void;
  state: ReturnType<typeof useHabitContributionPreview>;
}) {
  const { today, habit, setHabit, draft, setDraft } = state;
  const router = useRouter();
  return (
    <HabitFace
      habit={habit}
      today={today}
      timeZone="UTC"
      variant={variant}
      draft={draft}
      onDraft={setDraft}
      preview
      onFlip={onFlip}
      onSave={async () => {
        setHabit({ ...habit, ...draft });
      }}
      onCheck={() => {
        const days = habit.days.includes(today)
          ? habit.days.filter((day) => day !== today)
          : [...habit.days, today];
        setHabit({ ...habit, days, history: buildHabitHistory(days, today) });
      }}
      onInfo={() => router.push({ pathname: '/card-info', params: { id: 'habit-contributions' } })}
    />
  );
}

const styles = StyleSheet.create({
  card: { flex: 1, borderWidth: 1, borderRadius: 28, padding: 24, gap: 12, overflow: 'hidden' },
  footer: { flexDirection: 'row', alignItems: 'center', gap: 12, flexShrink: 0 },
  primary: {
    minHeight: 48,
    borderRadius: 28,
    paddingVertical: 12,
    paddingHorizontal: 12,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  iconButton: { width: 44, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: 48, borderRadius: 12, padding: 14, fontSize: 15, fontFamily: FONTS.regular },
});
