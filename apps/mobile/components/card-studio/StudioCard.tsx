import { useDeckCardLayout } from '@/components/native/deck/DeckCardLayout';
import * as React from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import {
  Check,
  Info,
  Play,
  ArrowUpRight,
  Timer,
  CalendarDays,
  ListChecks,
  FlipHorizontal2,
} from 'lucide-react-native';
import Svg, { Line } from 'react-native-svg';
import { uuidv7 } from 'uuidv7';
import {
  focusElapsed,
  shiftStudioDate,
  studioLocalDate,
  type CardStyle,
  type StudioHabit,
  type FocusSession,
  type WeeklyReview,
} from '@lucidity/shared';
import { useCardStudio, useStudioMutation, useWeeklyReview } from '@/hooks/useCardStudio';
import { useCardColors } from '@/components/native/deck/useCardColors';
import { useCardInfo } from '@/components/native/deck/CardInfoContext';
import {
  CARD_BOTTOM_PADDING,
  CARD_PADDING,
  CARD_RADIUS,
} from '@/components/native/deck/cardTokens';
import { FONTS } from '@/lib/fonts';
import { StudioButton, StudioText, ui } from './controls';
import { FlippableCard, useCardFlip } from './flippable-card';

export type NewCardId = 'habits' | 'focus' | 'weekly-review';
const NAMES = { habits: 'Daily rhythm', focus: 'Focus', 'weekly-review': 'Week in view' };
const ICONS = { habits: ListChecks, focus: Timer, 'weekly-review': CalendarDays };

function CardFrame({
  id,
  trailing,
  children,
  label,
  onPress,
  busy,
}: {
  id: NewCardId;
  trailing?: string;
  children: React.ReactNode;
  label: string;
  onPress: () => void;
  busy?: boolean;
}) {
  const colors = useCardColors();
  const info = useCardInfo();
  const flip = useCardFlip();
  const router = useRouter();
  const Icon = ICONS[id];
  const tile = useDeckCardLayout();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.background },
        tile && { padding: 16, paddingBottom: 16, gap: 12 },
      ]}>
      <View style={ui.row}>
        <Icon size={15} color={colors.muted} strokeWidth={1.8} />
        <StudioText size={12} bold muted style={{ flex: 1 }}>
          {NAMES[id].toUpperCase()}
        </StudioText>
        {trailing && (
          <StudioText size={12} muted>
            {trailing}
          </StudioText>
        )}
      </View>
      {tile ? (
        <ScrollView
          style={{ flex: 1, alignSelf: 'stretch' }}
          contentContainerStyle={{ flexGrow: 1, gap: 12 }}
          nestedScrollEnabled
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={styles.content}>{children}</View>
      )}
      <View style={[ui.row, { justifyContent: 'space-between' }]}>
        <StudioButton
          label={label}
          busy={busy}
          disabled={flip?.saving}
          onPress={onPress}
          style={{ flexShrink: 1 }}>
          {!busy &&
            (id === 'focus' && /^(Start|Resume)/.test(label) ? (
              <Play
                size={17}
                color={colors.background}
                fill={colors.background}
                style={{ marginLeft: 2 }}
              />
            ) : (
              <ArrowUpRight size={17} color={colors.background} />
            ))}
        </StudioButton>
        <View style={[ui.row, { gap: 0, flexShrink: 0 }]}>
          {flip && (
            <StudioButton
              secondary
              onPress={flip.flip}
              disabled={flip.disabled}
              busy={flip.saving}
              accessibilityLabel={`Flip ${NAMES[id]} to ${flip.style === 'glance' ? 'Act' : 'Glance'} view`}
              style={{ width: 44, minHeight: 44, paddingHorizontal: 0 }}>
              {!flip.saving && <FlipHorizontal2 size={20} color={colors.muted} strokeWidth={2} />}
            </StudioButton>
          )}
          <StudioButton
            secondary
            onPress={info ?? (() => router.push({ pathname: '/card-info', params: { id } }))}
            accessibilityLabel={`About ${NAMES[id]}`}
            style={{ width: 44, minHeight: 44, paddingHorizontal: 0 }}>
            <Info size={20} color={colors.muted} strokeWidth={2} />
          </StudioButton>
        </View>
      </View>
    </View>
  );
}

function useVariant(id: NewCardId, variant?: CardStyle) {
  const studio = useCardStudio();
  return { ...studio, variant: variant ?? studio.data?.preferences.styles[id] ?? 'act' };
}
function Heading({ children, size = 30 }: { children: React.ReactNode; size?: number }) {
  const tile = useDeckCardLayout();
  if (tile) size = Math.min(size, 26);
  return (
    <StudioText
      size={size}
      bold
      numberOfLines={3}
      style={{ lineHeight: size * 1.12, letterSpacing: -0.6 }}>
      {children}
    </StudioText>
  );
}
const previewToday = '2026-09-16';
const sampleHabits: StudioHabit[] = [
  {
    id: 'read',
    name: 'Make time to read.',
    goal: '20 minutes',
    archived: false,
    days: ['2026-09-10', '2026-09-11', '2026-09-13', '2026-09-15'],
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'move',
    name: 'Move a little',
    goal: '30 minutes',
    archived: false,
    days: [previewToday],
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 'write',
    name: 'Write something',
    goal: '3 sentences',
    archived: false,
    days: [],
    createdAt: '',
    updatedAt: '',
  },
];

export function HabitsCard({
  variant: override,
  preview = false,
}: {
  variant?: CardStyle;
  preview?: boolean;
}) {
  const studio = useVariant('habits', override);
  const write = useStudioMutation();
  const router = useRouter();
  const colors = useCardColors();
  const [samples, setSamples] = React.useState(sampleHabits);
  const today = preview ? previewToday : studioLocalDate(new Date(), studio.timeZone);
  const habits = (preview ? samples : (studio.data?.habits ?? [])).filter(
    (habit) => !habit.archived
  );
  const first = habits[0];
  const open = () => {
    if (!preview) router.push('/habits');
  };
  const check = (habit: StudioHabit, day = today) => {
    const checked = !habit.days.includes(day);
    if (preview)
      setSamples((list) =>
        list.map((item) =>
          item.id === habit.id
            ? {
                ...item,
                days: checked ? [...item.days, day] : item.days.filter((date) => date !== day),
              }
            : item
        )
      );
    else
      write.mutate({
        path: `/habits/${habit.id}/check-in`,
        method: 'PUT',
        body: { day, checked, timeZone: studio.timeZone },
      });
  };
  const days = Array.from({ length: 7 }, (_, i) => shiftStudioDate(today, i - 6));
  const error = !preview && studio.isError;
  return (
    <CardFrame
      id="habits"
      trailing={preview ? 'Preview' : 'Personal'}
      label={
        !preview && studio.isPending && !studio.data
          ? 'Loading habits…'
          : !first
            ? 'Create a habit'
            : studio.variant === 'glance'
              ? first.days.includes(today)
                ? 'Marked today'
                : 'Mark today'
              : 'View habits'
      }
      busy={!preview && (write.isPending || (studio.isPending && !studio.data))}
      onPress={() => (first && studio.variant === 'glance' ? check(first) : open())}>
      {!first ? (
        <>
          <Heading>Start with{'\n'}one small thing.</Heading>
          <StudioText muted>
            {studio.isPending
              ? 'Loading your habits…'
              : error
                ? 'Your habits couldn’t load. Open habits to try again.'
                : 'Choose a habit that matters to you. Your first check-in starts here.'}
          </StudioText>
        </>
      ) : studio.variant === 'glance' ? (
        <>
          <Heading size={34}>{first.name}</Heading>
          <StudioText muted numberOfLines={2}>
            {first.goal || 'A little, every day.'}
          </StudioText>
          <View style={{ flex: 1, justifyContent: 'center', gap: 14 }}>
            <View
              style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
              {days.map((day) => {
                const checked = first.days.includes(day);
                return (
                  <Pressable
                    key={day}
                    hitSlop={4}
                    disabled={write.pending}
                    onPress={() => check(first, day)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked }}
                    accessibilityLabel={`${first.name}, ${day}`}
                    style={{ minWidth: 36, minHeight: 68, alignItems: 'center', gap: 8 }}>
                    <View
                      style={{
                        width: 30,
                        height: 44,
                        borderRadius: 15,
                        borderWidth: day === today ? 2 : 0,
                        borderColor: colors.purple,
                        backgroundColor: checked ? colors.foreground : colors.track,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}>
                      {checked ? (
                        <Check size={16} color={colors.background} />
                      ) : (
                        <View
                          style={{
                            width: 6,
                            height: 6,
                            borderRadius: 3,
                            backgroundColor: colors.faint,
                          }}
                        />
                      )}
                    </View>
                    <StudioText size={11} muted>
                      {Number(day.slice(-2))}
                    </StudioText>
                  </Pressable>
                );
              })}
            </View>
            <StudioText size={13} muted>
              {days.filter((day) => first.days.includes(day)).length} of 7 days ·{' '}
              {first.days.includes(today) ? 'today is done' : 'today is still open'}
            </StudioText>
          </View>
          {error && (
            <StudioText size={12} muted>
              Saved view · reconnect to update
            </StudioText>
          )}
        </>
      ) : (
        <>
          <Heading>Daily rhythm</Heading>
          <StudioText size={14} muted>
            {habits.filter((habit) => habit.days.includes(today)).length} of {habits.length} done
            today
          </StudioText>
          <View style={{ gap: 8, marginTop: 4 }}>
            {habits.slice(0, 3).map((habit) => {
              const checked = habit.days.includes(today);
              return (
                <Pressable
                  key={habit.id}
                  onPress={() => check(habit)}
                  disabled={write.pending}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked, disabled: write.pending }}
                  accessibilityLabel={`${habit.name}, ${habit.goal}`}
                  style={[styles.habitRow, { backgroundColor: colors.raised }]}>
                  <View style={{ flex: 1, gap: 3 }}>
                    <StudioText bold size={14} numberOfLines={1}>
                      {habit.name}
                    </StudioText>
                    {!!habit.goal && (
                      <StudioText muted size={12} numberOfLines={1}>
                        {habit.goal}
                      </StudioText>
                    )}
                  </View>
                  <View
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 12,
                      borderWidth: checked ? 0 : 1,
                      borderColor: colors.faint,
                      backgroundColor: checked ? colors.foreground : colors.track,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}>
                    {checked && <Check size={15} color={colors.background} />}
                  </View>
                </Pressable>
              );
            })}
          </View>
          {habits.length > 3 && (
            <StudioText size={12} muted>
              +{habits.length - 3} more in habits
            </StudioText>
          )}
        </>
      )}
    </CardFrame>
  );
}

export function FocusCard({
  variant: override,
  preview = false,
}: {
  variant?: CardStyle;
  preview?: boolean;
}) {
  const tile = useDeckCardLayout();
  const studio = useVariant('focus', override);
  const write = useStudioMutation();
  const colors = useCardColors();
  const router = useRouter();
  const [minutes, setMinutes] = React.useState<25 | 50>(25);
  const [now, setNow] = React.useState(() => Date.now());
  const [sample, setSample] = React.useState<FocusSession | null>(null);
  const active = preview ? sample : studio.data?.focus.active;
  React.useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const remaining = active ? active.durationSeconds - focusElapsed(active, now) : minutes * 60;
  const expired = !!active && remaining <= 0;
  const expiredId = expired ? active.id : null;
  const { refetch } = studio;
  React.useEffect(() => {
    if (expiredId && !preview) void refetch();
  }, [expiredId, preview, refetch]);
  const time = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
  const action = () => {
    if (preview) {
      if (!sample || expired)
        setSample({
          id: 'preview',
          taskId: null,
          taskTitle: 'Prepare product review',
          durationSeconds: minutes * 60,
          elapsedSeconds: 0,
          resumedAt: new Date().toISOString(),
          startedAt: new Date().toISOString(),
          endedAt: null,
          status: 'running',
          revision: 0,
        });
      else
        setSample({
          ...sample,
          elapsedSeconds: focusElapsed(sample),
          resumedAt: sample.status === 'paused' ? new Date().toISOString() : null,
          status: sample.status === 'paused' ? 'running' : 'paused',
        });
      return;
    }
    if (active && !expired)
      write.mutate({
        path: `/focus/${active.id}`,
        method: 'PATCH',
        body: { action: active.status === 'paused' ? 'resume' : 'pause' },
      });
    else write.mutate({ path: '/focus', body: { id: uuidv7(), minutes } });
  };
  return (
    <CardFrame
      id="focus"
      trailing={
        preview
          ? 'Preview'
          : active?.status === 'paused'
            ? 'Paused'
            : active
              ? 'In progress'
              : undefined
      }
      label={
        !preview && studio.isPending && !studio.data
          ? 'Loading focus…'
          : expired
            ? 'Start again'
            : active
              ? active.status === 'paused'
                ? 'Resume focus'
                : 'Pause focus'
              : `Start ${minutes} min`
      }
      onPress={action}
      busy={!preview && (write.isPending || (studio.isPending && !studio.data))}>
      {studio.variant === 'act' ? (
        <>
          <Heading size={27}>Protect a little time.</Heading>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Choose a focus task or view session"
            onPress={() => {
              if (!preview) router.push('/focus');
            }}
            style={[styles.habitRow, { backgroundColor: colors.raised, minHeight: 44 }]}>
            <StudioText size={13} numberOfLines={2} style={{ flex: 1 }}>
              {active?.taskTitle ??
                (preview ? 'Prepare product review' : 'Choose a task · optional')}
            </StudioText>
            <ArrowUpRight size={15} color={colors.muted} />
          </Pressable>
          <Text
            style={[
              styles.time,
              { color: colors.foreground, marginVertical: 4 },
              tile && { fontSize: 48 },
            ]}>
            {time}
          </Text>
          {!active && (
            <View
              style={[
                ui.row,
                { padding: 4, borderRadius: 22, gap: 0, backgroundColor: colors.track },
              ]}>
              {([25, 50] as const).map((value) => (
                <Pressable
                  key={value}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: minutes === value }}
                  accessibilityLabel={`${value} minutes`}
                  onPress={() => setMinutes(value)}
                  style={{
                    flex: 1,
                    minHeight: 44,
                    borderRadius: 18,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: minutes === value ? colors.foreground : 'transparent',
                  }}>
                  <Text
                    style={{
                      fontFamily: FONTS.semibold,
                      color: minutes === value ? colors.background : colors.muted,
                    }}>
                    {value} min
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
          <StudioText size={12} muted style={{ textAlign: 'center' }}>
            {expired
              ? 'Session complete. Take a breath.'
              : active
                ? 'Your session stays with you when you leave the app.'
                : `Then take a ${minutes === 25 ? 5 : 10} minute break.`}
          </StudioText>
        </>
      ) : (
        <>
          <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', minHeight: 194 }}>
            <Svg width={194} height={194} viewBox="0 0 194 194" accessibilityElementsHidden>
              {Array.from({ length: 60 }, (_, i) => {
                const a = (i * Math.PI) / 30;
                const inner = i % 5 === 0 ? 82 : 88;
                return (
                  <Line
                    key={i}
                    x1={97 + Math.sin(a) * inner}
                    y1={97 - Math.cos(a) * inner}
                    x2={97 + Math.sin(a) * 94}
                    y2={97 - Math.cos(a) * 94}
                    stroke={i % 5 === 0 ? colors.foreground : colors.faint}
                    strokeWidth={i % 5 === 0 ? 2 : 1}
                  />
                );
              })}
            </Svg>
            <View style={{ position: 'absolute', alignItems: 'center' }}>
              <Text style={[styles.time, { color: colors.foreground, fontSize: 48 }]}>{time}</Text>
              <StudioText size={10} muted>
                MINUTES OF FOCUS
              </StudioText>
            </View>
          </View>
          <StudioText size={16} bold numberOfLines={2} style={{ textAlign: 'center' }}>
            {active?.taskTitle ?? (preview ? 'Prepare product review' : 'A little space to focus.')}
          </StudioText>
          <StudioText size={12} muted style={{ textAlign: 'center' }}>
            {active
              ? expired
                ? 'Session complete'
                : active.status === 'paused'
                  ? 'Ready when you are.'
                  : 'One thing at a time.'
              : 'Give one thing your full attention.'}
          </StudioText>
        </>
      )}
    </CardFrame>
  );
}

const sampleWeek: WeeklyReview = {
  start: '2026-09-07',
  end: '2026-09-14',
  total: 12,
  refreshedAt: '',
  tasks: [],
  nextOffset: null,
  days: [1, 2, 0, 3, 1, 3, 2].map((count, i) => ({
    date: shiftStudioDate('2026-09-07', i),
    count,
  })),
  projects: [
    { id: '1', name: 'Lucidity', count: 6 },
    { id: '2', name: 'Home', count: 4 },
    { id: '3', name: 'Learning', count: 2 },
  ],
};
export function WeeklyCard({
  variant: override,
  preview = false,
}: {
  variant?: CardStyle;
  preview?: boolean;
}) {
  const tile = useDeckCardLayout();
  const studio = useVariant('weekly-review', override);
  const query = useWeeklyReview(0, 0, !preview);
  const week = preview ? sampleWeek : query.data;
  const colors = useCardColors();
  const router = useRouter();
  return (
    <CardFrame
      id="weekly-review"
      trailing={preview ? 'Preview' : 'Last week'}
      label={
        !preview && !week
          ? query.isError
            ? 'Try again'
            : 'Loading review…'
          : studio.variant === 'act'
            ? 'See finished tasks'
            : 'Review week'
      }
      busy={!preview && !week && query.isPending}
      onPress={() => {
        if (!preview) {
          if (!week && query.isError) void query.refetch();
          else router.push('/weekly-review');
        }
      }}>
      {!week ? (
        <>
          <Heading>Your week,{'\n'}in perspective.</Heading>
          <StudioText muted>
            {query.isError
              ? 'Your review couldn’t load. Open it to try again.'
              : 'Gathering your completed tasks…'}
          </StudioText>
        </>
      ) : studio.variant === 'glance' ? (
        <>
          <View style={[ui.row, { alignItems: 'center', gap: 16 }]}>
            <StudioText size={tile ? 64 : 80} style={{ letterSpacing: -3 }}>
              {new Intl.NumberFormat(undefined, {
                notation: 'compact',
                maximumFractionDigits: 1,
              }).format(week.total)}
            </StudioText>
            <StudioText size={tile ? 20 : 23} bold>
              things{'\n'}finished
            </StudioText>
          </View>
          <StudioText muted size={14}>
            {week.total
              ? `Across ${week.projects.length} ${week.projects.length === 1 ? 'project' : 'projects'}. A week of moving forward.`
              : 'A quiet week. Every new week is a fresh start.'}
          </StudioText>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'flex-end',
              flex: 1,
              gap: 12,
              marginTop: 14,
            }}>
            {week.days.map((day, i) => (
              <View
                key={day.date}
                style={{ flex: 1, alignItems: 'center', gap: 8 }}
                accessible
                accessibilityLabel={`${day.date}, ${day.count} completed tasks`}>
                <View
                  style={{
                    width: '100%',
                    maxWidth: 28,
                    height: Math.max(
                      3,
                      (day.count / Math.max(1, ...week.days.map((d) => d.count))) * 76
                    ),
                    borderRadius: 8,
                    backgroundColor: i === 6 ? colors.purple : colors.foreground,
                    opacity: day.count ? 1 : 0.18,
                  }}
                />
                <StudioText muted size={10}>
                  {['M', 'T', 'W', 'T', 'F', 'S', 'S'][i]}
                </StudioText>
              </View>
            ))}
          </View>
        </>
      ) : (
        <>
          <Heading>Where your{'\n'}week went.</Heading>
          <StudioText muted size={14}>
            {week.total} tasks completed across {week.projects.length}{' '}
            {week.projects.length === 1 ? 'project' : 'projects'}.
          </StudioText>
          <View style={{ gap: 18, marginTop: 8 }}>
            {week.projects.slice(0, 3).map((project) => (
              <View key={project.id ?? 'personal'} style={{ gap: 9 }}>
                <View style={[ui.row, { justifyContent: 'space-between' }]}>
                  <StudioText size={14} bold numberOfLines={1} style={{ flex: 1 }}>
                    {project.name}
                  </StudioText>
                  <StudioText size={14} muted>
                    {project.count}
                  </StudioText>
                </View>
                <View style={{ height: 5, borderRadius: 3, backgroundColor: colors.track }}>
                  <View
                    style={{
                      height: 5,
                      borderRadius: 3,
                      width: `${(project.count / Math.max(1, week.total)) * 100}%`,
                      backgroundColor: colors.foreground,
                    }}
                  />
                </View>
              </View>
            ))}
            {!week.total && (
              <StudioText muted>
                No completed tasks last week. There’s room to start again.
              </StudioText>
            )}
          </View>
          {week.projects.length > 3 && (
            <StudioText size={12} muted>
              +{week.projects.length - 3} more projects
            </StudioText>
          )}
        </>
      )}
    </CardFrame>
  );
}

export function StudioCard({
  id,
  variant,
  preview,
}: {
  id: NewCardId;
  variant?: CardStyle;
  preview?: boolean;
}) {
  const Card = id === 'habits' ? HabitsCard : id === 'focus' ? FocusCard : WeeklyCard;
  // Gallery previews have explicit variants and never change account preferences.
  if (preview || variant) return <Card variant={variant} preview={preview} />;
  return <FlippableCard id={id}>{(style) => <Card variant={style} />}</FlippableCard>;
}
const styles = StyleSheet.create({
  card: {
    flex: 1,
    padding: CARD_PADDING,
    paddingBottom: CARD_BOTTOM_PADDING,
    borderRadius: CARD_RADIUS,
    gap: 20,
  },
  content: { flex: 1, minHeight: 0, gap: 12 },
  habitRow: {
    minHeight: 60,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  time: {
    fontFamily: FONTS.medium,
    fontSize: 60,
    letterSpacing: -2,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
});
