import { useDeckCardLayout } from '@/components/native/deck/DeckCardLayout';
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
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useRouter } from 'expo-router';
import { Check, FlipHorizontal2, Info, Plus } from 'lucide-react-native';
import {
  HABIT_COLORS,
  HabitColorSchema,
  buildHabitHistory,
  shiftStudioDate,
  studioLocalDate,
  type CardStyle,
  type HabitColor,
  type HabitIcon,
  type StudioHabit,
} from '@lucidity/shared';
import { useCardStudio, useStudioMutation } from '@/hooks/useCardStudio';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useCardInfo } from '@/components/native/deck/CardInfoContext';
import { FONTS } from '@/lib/fonts';
import { useCardColors } from '@/components/native/deck/useCardColors';
import { HabitIconPicker } from './habit-icon-picker';
import { HabitContributionFront } from './habit-contribution-front';
import { FlippableCard, useCardFlip } from './flippable-card';

type Draft = { name: string; goal: string; color: HabitColor; icon: HabitIcon };
const habitDraft = (habit: StudioHabit): Draft => ({
  name: habit.name,
  goal: habit.goal,
  color: habit.color ?? 'green',
  icon: habit.icon ?? 'check',
});
const sameDraft = (a: Draft, b: Draft) =>
  a.name === b.name && a.goal === b.goal && a.color === b.color && a.icon === b.icon;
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
/** Both labels share one measured footprint; a check-in only fades the text, never the capsule. */
function CheckInLabel({ checked, compact }: { checked: boolean; compact: boolean }) {
  const reduceMotion = useReducedMotion();
  const progress = useSharedValue(checked ? 1 : 0);
  React.useEffect(() => {
    progress.set(withTiming(checked ? 1 : 0, { duration: reduceMotion ? 0 : 160 }));
  }, [checked, progress, reduceMotion]);
  const markStyle = useAnimatedStyle(() => ({ opacity: 1 - progress.get() }));
  const markedStyle = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const marked = compact ? 'Marked' : 'Marked today';
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ flexShrink: 1 }}>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
        style={[styles.primaryLabel, { opacity: 0 }]}>
        {marked}
      </Text>
      <Animated.Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
        style={[styles.primaryLabel, StyleSheet.absoluteFill, markStyle]}>
        {compact ? 'Mark' : 'Mark today'}
      </Animated.Text>
      <Animated.Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.6}
        style={[styles.primaryLabel, StyleSheet.absoluteFill, markedStyle]}>
        {marked}
      </Animated.Text>
    </View>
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
  const ink = '#1C1C1E';
  const checkInAction = !editing && checked !== undefined;
  const { fontScale } = useWindowDimensions();
  const compactLabel = editing
    ? 'Save'
    : checked
      ? 'Marked'
      : label === 'Mark today'
        ? 'Mark'
        : label === 'Create a habit'
          ? 'Create'
          : label;
  return (
    <View style={styles.footer}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={
          checkInAction && checked ? 'Tap again to clear today’s check-in.' : undefined
        }
        accessibilityState={{
          disabled: !!(disabled || busy),
          busy: !!busy,
          ...(checkInAction ? { selected: checked } : {}),
        }}
        disabled={disabled || busy}
        onPress={onPress}
        style={({ pressed }) => [
          styles.primary,
          {
            backgroundColor: '#FFFFFF',
            opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
          },
        ]}>
        {checkInAction ? (
          <CheckInLabel checked={!!checked} compact={fontScale > 1.5} />
        ) : (
          <Text numberOfLines={2} style={styles.primaryLabel}>
            {fontScale > 1.5 ? compactLabel : label}
          </Text>
        )}
        <View
          style={styles.primaryIcon}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants">
          {busy ? (
            <ActivityIndicator size="small" color={ink} />
          ) : !editing ? (
            checkInAction ? (
              <Check size={17} color={ink} />
            ) : (
              <Plus size={17} color={ink} />
            )
          ) : null}
        </View>
      </Pressable>
      <View style={{ flex: 1 }} />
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
      <HabitIconPicker
        value={draft.icon}
        onChange={(icon) => onDraft({ ...draft, icon })}
        disabled={disabled}
        foreground={palette.foreground}
        muted={palette.muted}
        accent={palette.accent}
        surface={palette.tint}
      />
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
  const tile = useDeckCardLayout();
  const habitPalette = useHabitPalette(editing ? draft.color : (habit.color ?? 'green'));
  const cardColors = useCardColors();
  const palette = editing
    ? habitPalette
    : {
        ...habitPalette,
        background: cardColors.background,
        foreground: cardColors.foreground,
        muted: cardColors.muted,
        unlogged: habitPalette.dark ? '#303533' : '#DDE2DF',
        unavailable: habitPalette.dark ? '#252527' : '#E9E9ED',
      };
  const checked = habit.days.includes(today);
  return (
    <View
      testID={`habit-contribution-${editing ? 'edit' : 'graph'}`}
      style={[
        styles.card,
        tile && { padding: 16 },
        {
          backgroundColor: palette.background,
          borderColor: palette.border,
          borderWidth: editing ? 1 : 0,
        },
      ]}>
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
          <HabitContributionFront
            habit={habit}
            today={today}
            timeZone={timeZone}
            colors={palette}
          />
        )}
        {(preview || status) && (
          <Copy palette={palette} size={11} muted accessibilityLiveRegion="polite">
            {preview ? 'Preview · example data' : status}
          </Copy>
        )}
      </ScrollView>
      <Footer
        palette={palette}
        label={editing ? 'Save changes' : checked ? 'Marked today' : 'Mark today'}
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
      (['name', 'goal', 'color', 'icon'] as const)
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
  const tile = useDeckCardLayout();
  const habit = studio.data?.habits.find((item) => item.id === habitId && !item.archived);
  if (habit) return <ExistingHabit key={habit.id} habit={habit} />;
  const loading = !studio.data && !studio.isError;
  const failed = !studio.data && studio.isError;
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: palette.background, borderColor: palette.border },
        tile && { padding: 16 },
      ]}>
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
      icon: 'guitar',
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
    borderRadius: 30,
    paddingVertical: 12,
    paddingHorizontal: 20,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  primaryLabel: {
    fontFamily: FONTS.semibold,
    fontSize: 15,
    color: '#1C1C1E',
    textAlign: 'center',
    flexShrink: 1,
  },
  primaryIcon: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center' },
  iconButton: { width: 44, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  input: { minHeight: 48, borderRadius: 12, padding: 14, fontSize: 15, fontFamily: FONTS.regular },
});
