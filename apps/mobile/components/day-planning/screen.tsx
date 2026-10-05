import * as React from 'react';
import { ActivityIndicator, Alert, BackHandler, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import Animated, { Easing, FadeIn, FadeInDown, ReduceMotion, useReducedMotion } from 'react-native-reanimated';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronRight } from 'lucide-react-native';
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
import { useIsFocused, useHeaderHeight } from 'expo-router/react-navigation';
import { useAuth } from '@clerk/clerk-expo';
import { useMutation, useQuery } from '@tanstack/react-query';
import { uuidv7 } from 'uuidv7';
import { PlanDateSchema, type ComputerProvider, type DayPlanItem, type PlanTask } from '@lucidity/shared';
import { dayPlansApi, PlanningUnavailableError } from '@/api/day-plans';
import { getApiUrl } from '@/api/client';
import { tasksApi } from '@/api/tasks';
import { useDayPlan, usePlanningDay } from '@/hooks/useDayPlan';
import { useDayPlanDraft } from '@/hooks/useDayPlanDraft';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { useRNBarReserve } from '@/components/tabbar/chrome';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useSheetStore } from '@/stores/sheetStore';
import { useComputerAvailability, useComputerStore } from '@/stores/computerStore';
import { beginPlanDraft, addDraftTask, draftItemKey, preparePlanSave, reviewPlanDraft, type PlanDraft } from '@/lib/day-plan-draft';
import type { PlanningProgress } from '@/lib/day-plan-interpretation';
import { friendlyPlanningError } from '@/lib/day-plan-errors';
import { COLORS } from '@/lib/theme';
import { PlanningButton, PlanningIconButton, PlanningMenu, PlanningText } from './controls';
import { PlanningWelcome } from './welcome';
import { PlanningCapture, PlanningCaptureActions } from './capture';
import { PlanningReview, type PlanningReviewHandle } from './review';
import { PlanningSaved } from './saved-plan';
import { PlanningTaskPicker } from './task-picker';
import type { PlanningFieldHandle } from './field';

const STEP_EASING = Easing.bezier(0.23, 1, 0.32, 1);
const STEP_ENTER = FadeInDown.duration(180).easing(STEP_EASING)
  .withInitialValues({ opacity: 0, transform: [{ translateY: 8 }] }).reduceMotion(ReduceMotion.System);
const STEP_FADE = FadeIn.duration(120).easing(STEP_EASING).reduceMotion(ReduceMotion.Never);

export function DayPlanningScreen({ legacyFallback, dueTasksHref = '/(tabs)/(dashboard)/due-today' }: { legacyFallback?: React.ReactNode; dueTasksHref?: Href }) {
  const day = usePlanningDay();
  const { userId } = useAuth();
  const params = useLocalSearchParams<{ date?: string }>();
  const [draftDay, setDraftDay] = React.useState<typeof day | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  const onEditing = React.useCallback((active: boolean) => setDraftDay((previous) => active ? previous ?? day : null), [day]);
  const pinnedDay = draftDay ?? day;
  const date = PlanDateSchema.safeParse(params.date).success ? params.date! : pinnedDay.date;
  if (!userId) return null;
  return <PlanningSession key={`${getApiUrl()}:${userId}:${date}:${attempt}`} date={date} timeZone={pinnedDay.timeZone}
    owner={userId} historical={date !== day.date && !draftDay} legacyFallback={legacyFallback} dueTasksHref={dueTasksHref}
    onEditing={onEditing} onRetryStorage={() => setAttempt((value) => value + 1)} />;
}

function PlanningSession({ date, timeZone, owner, historical, legacyFallback, dueTasksHref, onEditing, onRetryStorage }: {
  date: string; timeZone: string; owner: string; historical: boolean; legacyFallback?: React.ReactNode; dueTasksHref: Href;
  onEditing: (editing: boolean) => void; onRetryStorage: () => void;
}) {
  const router = useRouter();
  const query = useDayPlan(date);
  const local = useDayPlanDraft(JSON.stringify([getApiUrl(), owner, date]));
  const { draft } = local;
  const focused = useIsFocused();
  const field = React.useRef<PlanningFieldHandle>(null);
  const pickerField = React.useRef<PlanningFieldHandle>(null);
  const reviewFields = React.useRef<PlanningReviewHandle>(null);
  const [error, setError] = React.useState<string | null>(null);
  const defaultProvider = useComputerStore((state) => state.presence?.runtime?.defaults.code ?? 'claude');
  const [chosenProvider, setChosenProvider] = React.useState<ComputerProvider>();
  const provider = chosenProvider ?? defaultProvider;
  const alternative = provider === 'claude' ? 'codex' : 'claude';
  const alternativeAvailability = useComputerAvailability('day-plan', alternative);
  const [search, setSearch] = React.useState('');
  const [searchTerm, setSearchTerm] = React.useState('');
  const [resolving, setResolving] = React.useState<string | null>(null);
  const [openingTask, setOpeningTask] = React.useState(false);
  const scroller = React.useRef<ScrollView>(null);
  const [picker, setPicker] = React.useState<'tasks' | 'previous' | null>(null);
  const [paused, setPaused] = React.useState(false);
  const [typeImmediately, setTypeImmediately] = React.useState(false);
  const [clearedText, setClearedText] = React.useState<string | null>(null);
  const [keyboardVisible, setKeyboardVisible] = React.useState(() => Keyboard.isVisible());
  React.useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardVisible(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const editing = !!draft && !paused;
  const saving = React.useRef(false);
  const plan = query.data?.plan ?? null;
  const locked = query.save.isPending || !!draft?.pendingSave;
  React.useEffect(() => onEditing(!!draft), [draft, onEditing]);
  const voice = useVoiceInput({ enabled: focused && !historical, rollOverAtCap: true, onFinal: (words) => {
    const old = local.current.current;
    if (!old) return;
    const text = [(field.current?.read() ?? old.text).trim(), words].filter(Boolean).join('\n');
    setClearedText(null);
    field.current?.write(text);
    local.update({ ...old, text, pendingSave: null });
  } });
  const { refetch } = query;
  useFocusEffect(React.useCallback(() => { void refetch(); }, [refetch]));
  React.useEffect(() => {
    const timer = setTimeout(() => setSearchTerm(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const candidates = useQuery({ queryKey: ['plan-task-search', getApiUrl(), owner, searchTerm],
    queryFn: ({ signal }) => dayPlansApi.search(searchTerm, signal), enabled: editing && picker === 'tasks', staleTime: 15_000, retry: false });
  const reviewing = React.useRef<AbortController | null>(null);
  const [reviewProgress, setReviewProgress] = React.useState<PlanningProgress>('thinking');
  const interpretation = useMutation({ mutationFn: ({ text, signal, provider }: { text: string; signal: AbortSignal; provider: ComputerProvider }) =>
    dayPlansApi.interpret(text, signal, provider, setReviewProgress) });
  React.useEffect(() => () => { reviewing.current?.abort(); }, []);
  const stopReview = () => { reviewing.current?.abort(); setError('Review stopped. Your words are saved.'); };

  const start = (mode: 'voice' | 'type' | 'manual') => {
    setError(null); setPaused(false); setPicker(null); setTypeImmediately(mode === 'type');
    const next = local.current.current ?? beginPlanDraft(plan);
    local.update({ ...next, stage: mode === 'manual' ? 'review' : 'capture' });
    if (mode === 'voice') voice.openSession();
    scroller.current?.scrollTo({ y: 0, animated: false });
  };
  const change = (next: PlanDraft) => { setError(null); local.update(next); };
  const add = (task: PlanTask) => {
    const current = local.current.current;
    const alreadyChosen = current?.items.some((item) => draftItemKey(item) === `${task.id}:${task.occurrenceId ?? ''}`);
    if (current && current.items.length >= 30 && !alreadyChosen) {
      setError('This plan has 30 tasks. Remove one before adding another.');
      return;
    }
    local.update((old) => old ? { ...addDraftTask(old, task), unresolved: old.unresolved.filter((words) => words !== resolving) } : old);
    setResolving(null); setSearch(''); setPicker(null); Keyboard.dismiss(); scroller.current?.scrollTo({ y: 0, animated: false });
  };
  const addNew = (raw: string) => {
    const title = raw.trim();
    if (!title || title.length > 500) { setError('Use a task title of 1 to 500 characters.'); return; }
    if ((local.current.current?.items.length ?? 0) >= 30) { setError('This plan has 30 tasks. Remove one before adding another.'); return; }
    local.update((old) => old ? { ...old, pendingSave: null,
      unresolved: old.unresolved.filter((words) => words !== resolving),
      items: [...old.items, { input: { kind: 'new', taskId: uuidv7(), title, focus: false }, task: null }] } : old);
    setResolving(null); setSearch(''); setPicker(null); Keyboard.dismiss(); scroller.current?.scrollTo({ y: 0, animated: false });
  };
  const review = async (reviewProvider = provider) => {
    if (reviewing.current || interpretation.isPending) return;
    const old = local.current.current;
    if (!old) return;
    const next = { ...old, text: field.current?.read() ?? old.text };
    const controller = new AbortController();
    reviewing.current = controller;
    local.update(next); field.current?.blur(); Keyboard.dismiss(); setError(null);
    try {
      await local.flush(next);
      const result = await interpretation.mutateAsync({ text: next.text, signal: controller.signal, provider: reviewProvider });
      if (controller.signal.aborted) return;
      local.update(reviewPlanDraft(next, result, uuidv7));
      scroller.current?.scrollTo({ y: 0, animated: true });
    } catch (failure) { if (!controller.signal.aborted) setError((failure as Error).message); }
    finally { if (reviewing.current === controller) reviewing.current = null; }
  };
  const clearText = () => {
    const old = local.current.current;
    if (!old || locked || interpretation.isPending || voice.recording || voice.opening || voice.stopping) return;
    const text = field.current?.read() ?? old.text;
    if (!text.trim()) return;
    setClearedText(text); setError(null); setTypeImmediately(false);
    field.current?.write(''); field.current?.blur(); Keyboard.dismiss();
    local.update({ ...old, text: '' });
  };
  const undoClear = () => {
    const old = local.current.current;
    if (!old || clearedText === null || locked || interpretation.isPending) return;
    field.current?.write(clearedText);
    local.update({ ...old, text: clearedText });
    setClearedText(null);
  };
  const save = async () => {
    const old = local.current.current?.pendingSave ? local.current.current : reviewFields.current?.read() ?? local.current.current;
    if (!old || saving.current) return;
    saving.current = true; setError(null); Keyboard.dismiss();
    try {
      if (old.items.some((item) => item.input.kind === 'new' && !item.input.title.trim())) throw new Error('Add a title to each new task before saving.');
      const request = preparePlanSave(old, timeZone, uuidv7);
      await local.flush({ ...old, pendingSave: request });
      await query.save.mutateAsync(request);
      await local.flush(null);
      scroller.current?.scrollTo({ y: 0, animated: true });
    } catch (failure) { setError((failure as Error).message); }
    finally { saving.current = false; }
  };
  const discard = () => Alert.alert('Discard this draft?', 'Your saved plan and existing tasks will stay as they are.', [
    { text: 'Keep draft', style: 'cancel' },
    { text: 'Discard draft', style: 'destructive', onPress: () => {
      voice.closeSession(); local.update(null); setPicker(null); setPaused(false); setError(null); setClearedText(null); void query.refetch();
    } },
  ]);
  const open = async (item: DayPlanItem) => {
    setOpeningTask(true); setError(null);
    try {
      const [task, occurrence] = await Promise.all([tasksApi.get(item.taskId), item.occurrenceId ? tasksApi.occurrence(item.taskId, item.occurrenceId) : undefined]);
      useSheetStore.getState().openSheet(task, occurrence);
    } catch (failure) { setError((failure as Error).message); }
    finally { setOpeningTask(false); }
  };

  const keepCurrentWords = () => {
    const current = local.current.current;
    if (!current) return;
    if (current.stage === 'review') local.update(reviewFields.current?.read() ?? current);
    else {
      const text = [field.current?.read() ?? current.text, voice.partial].filter(Boolean).join('\n');
      voice.closeSession();
      local.update({ ...current, text });
    }
  };
  const close = () => {
    if (query.save.isPending || interpretation.isPending) return;
    keepCurrentWords(); Keyboard.dismiss(); setPicker(null); setPaused(true); setError(null);
    scroller.current?.scrollTo({ y: 0, animated: false });
  };
  const backToThoughts = draft?.stage === 'review' && !!draft.text.trim() && !locked;
  const back = () => {
    if (query.save.isPending || interpretation.isPending) return;
    Keyboard.dismiss(); setError(null);
    if (picker) { setPicker(null); setResolving(null); }
    else if (backToThoughts) {
      keepCurrentWords(); setTypeImmediately(false);
      local.update((old) => old ? { ...old, stage: 'capture' } : old);
    } else close();
    scroller.current?.scrollTo({ y: 0, animated: false });
  };
  const backRef = React.useRef(back);
  React.useLayoutEffect(() => { backRef.current = back; });
  useFocusEffect(React.useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!editing) return false;
      backRef.current(); return true;
    });
    return () => subscription.remove();
  }, [editing]));
  const showPicker = (kind: 'tasks' | 'previous', words?: string) => {
    keepCurrentWords(); Keyboard.dismiss(); setPicker(kind); setResolving(words ?? null);
    setSearch(words ?? ''); setSearchTerm(words ?? ''); setError(null);
    scroller.current?.scrollTo({ y: 0, animated: false });
  };
  const previous = query.data?.previous;
  const unfinished = previous?.items.filter((item) => item.task && !item.task.completed &&
    !draft?.items.some((row) => draftItemKey(row) === `${item.taskId}:${item.occurrenceId ?? ''}`)) ?? [];
  const { colorScheme, setColorScheme } = useColorScheme();
  const insets = useSafeAreaInsets();
  const reserve = useRNBarReserve();
  const headerHeight = useHeaderHeight();
  const colors = COLORS[colorScheme];
  const loading = !local.loaded || (query.data === undefined && !draft);
  const reducedMotion = useReducedMotion();
  const entrance = reducedMotion ? STEP_FADE : STEP_ENTER;
  // Only changing steps remounts content; typing, recording and request updates keep native fields alive.
  const step = loading ? 'loading' : editing ? picker ?? draft!.stage : plan ? 'saved' : 'welcome';
  const header = editing || historical;
  const saveVisible = editing && draft?.stage === 'review' && !picker;
  const captureVisible = editing && draft?.stage === 'capture' && !picker;
  const footerVisible = saveVisible || captureVisible;
  const message = local.error ?? error ?? query.error?.message;
  const reviewFailed = captureVisible && interpretation.isError && message === interpretation.error.message;
  const errorNotice = message ? <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ gap: 8 }}>
    <PlanningText size={14}>{friendlyPlanningError(message, !!draft, reviewFailed ? interpretation.variables?.provider : undefined)}</PlanningText>
    {reviewFailed && <>
      {alternativeAvailability.canSend && <PlanningButton secondary label={`Retry with ${alternative === 'claude' ? 'Claude' : 'Codex'}`}
        disabled={locked || interpretation.isPending || voice.recording || voice.opening || voice.stopping}
        onPress={() => { setChosenProvider(alternative); void review(alternative); }} />}
      <PlanningButton secondary label="Connection details" onPress={() => router.push('/connect-computer')} />
    </>}
  </View> : null;
  const displayDate = new Date(`${date}T12:00:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
  if (query.error instanceof PlanningUnavailableError && legacyFallback) return legacyFallback;

  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    keyboardVerticalOffset={Platform.OS === 'android' && header ? headerHeight : 0} enabled={footerVisible}>
    <Stack.Screen options={{ headerShown: header, title: historical ? 'Previous plan' : picker ? 'Add to your day' : draft?.stage === 'review' ? 'Review your day' : 'Your thoughts',
      headerLargeTitle: false, headerLargeTitleEnabled: false, headerBackVisible: historical,
      ...(editing ? { headerLeft: () => <HeaderGlassButton systemImage={picker || backToThoughts ? 'chevron.left' : 'xmark'} accessibilityLabel={picker ? 'Back to review' : backToThoughts ? 'Back to thoughts' : 'Close planning'} onPress={back} />,
        headerRight: () => <PlanningMenu actions={[{ id: 'close', title: 'Close planning', attributes: { disabled: query.save.isPending || interpretation.isPending } },
          { id: 'discard', title: 'Discard draft', attributes: { destructive: true, disabled: query.save.isPending || interpretation.isPending } }]}
          onSelect={(id) => id === 'close' ? close() : discard()} /> } : {}) }} />
    <ScrollView ref={scroller} style={{ flex: 1 }} contentInsetAdjustmentBehavior="never" automaticallyAdjustKeyboardInsets={!footerVisible} keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 28, paddingTop: header ? (Platform.OS === 'ios' ? Math.max(headerHeight, insets.top + 44) : 0) + 20 : insets.top + 12,
        paddingBottom: footerVisible ? 16 : reserve + 20, maxWidth: 640, width: '100%', alignSelf: 'center' }}>
      <Animated.View key={step} entering={loading ? undefined : entrance} style={{ flexGrow: 1, gap: 20 }}>
        {!header && <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end' }}>
          <PlanningMenu actions={[
            { id: 'manual', title: plan ? 'Edit my plan' : 'Choose tasks myself', attributes: { disabled: loading } },
            ...(draft ? [{ id: 'discard', title: 'Discard draft', attributes: { destructive: true } }] : []),
            ...(previous ? [{ id: 'previous', title: 'Previous plan' }] : []),
            { id: 'deck', title: 'Open Deck' },
            { id: 'activity', title: 'Activity' },
            { id: 'appearance', title: colorScheme === 'dark' ? 'Light Mode' : 'Dark Mode' },
            { id: 'settings', title: 'Settings' },
          ]} onSelect={(id) => {
            if (id === 'manual') { start('manual'); if (!plan) setPicker('tasks'); }
            else if (id === 'discard') discard();
            else if (id === 'previous' && previous) router.push({ pathname: '/(tabs)/(dashboard)/plan', params: { date: previous.date } });
            else if (id === 'deck') router.push('/(tabs)/(dashboard)/deck');
            else if (id === 'appearance') setColorScheme(colorScheme === 'dark' ? 'light' : 'dark');
            else if (id === 'activity') router.push('/notifications');
            else if (id === 'settings') router.push('/settings');
          }} />
        </View>}
        {loading ? <View style={{ flex: 1, justifyContent: 'center', gap: 16 }}>
          {query.error || local.error ? <>
            <PlanningText size={28} bold>Let’s try that again.</PlanningText>
            <PlanningText muted>{local.error ?? 'Couldn’t reach your plan. Check your connection and try again.'}</PlanningText>
            <PlanningButton label="Try again" onPress={() => { if (!local.loaded) onRetryStorage(); else void query.refetch(); }} />
          </> : <><ActivityIndicator /><PlanningText muted>Opening your day…</PlanningText></>}
        </View> : <>
          {!footerVisible && errorNotice}
          {!editing && !plan && !historical && <PlanningWelcome date={displayDate} hasDraft={!!draft}
            onSpeak={() => start('voice')} onType={() => start('type')} onResume={() => setPaused(false)} />}
          {!editing && !plan && historical && <PlanningText muted>No saved plan for this day.</PlanningText>}
          {editing && draft && !picker && draft.stage === 'capture' && <PlanningCapture text={draft.text} autoFocus={typeImmediately} fieldRef={field} voice={voice} busy={interpretation.isPending} locked={locked}
            onChange={(text) => { if (text.trim()) setClearedText(null); local.update((old) => old ? { ...old, text } : old); }}
            onFocus={() => scroller.current?.scrollToEnd({ animated: true })} />}
          {editing && draft && !picker && draft.stage === 'review' && <>
            <PlanningReview onEditWords={() => { keepCurrentWords(); local.update((old) => old ? { ...old, stage: 'capture' } : old); setTypeImmediately(true); scroller.current?.scrollTo({ y: 0, animated: false }); }} ref={reviewFields} draft={draft} locked={locked} onChange={change} previousCount={unfinished.length}
              onPrevious={() => showPicker('previous')} onAdd={() => showPicker('tasks')} onResolve={(words) => showPicker('tasks', words)} />
          </>}
          {editing && draft && picker === 'tasks' && <>
            {!!resolving && <PlanningText muted>{`Choosing a task for: ${resolving}`}</PlanningText>}
            <PlanningTaskPicker field={pickerField} query={search} onQuery={setSearch} tasks={candidates.data ?? []} busy={candidates.isFetching}
              error={candidates.error?.message ?? null} locked={locked} chosen={draft.items.map(draftItemKey)} onAdd={add} onNew={addNew} onRetry={() => void candidates.refetch()} />
          </>}
          {editing && picker === 'previous' && <View style={{ gap: 24 }}>
            <PlanningText size={32} bold>Still on your mind?</PlanningText>
            <PlanningText muted>Bring forward only what belongs in today.</PlanningText>
            {unfinished.map((item) => <View key={`${item.taskId}:${item.occurrenceId}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View style={{ flex: 1 }}><PlanningText size={17}>{item.task!.title}</PlanningText><PlanningText size={12} muted>{item.task!.projectName ?? 'Inbox'}</PlanningText></View>
              <PlanningIconButton icon="plus" label={`Bring forward ${item.task!.title}`} disabled={locked} onPress={() => add(item.task!)} />
            </View>)}
            {!unfinished.length && <PlanningText muted>Nothing unfinished to bring forward.</PlanningText>}
          </View>}
          {!editing && plan && <>
            <PlanningText size={13} muted>{displayDate}</PlanningText>
            <PlanningSaved plan={plan} historical={historical} busy={query.completion.isPending || openingTask}
              onOpen={(item) => void open(item)} onToggle={(item) => {
                setError(null); query.completion.mutate(item, { onError: (failure) => setError(failure.message) });
              }} />
            {!historical && <PlanningButton label={draft ? 'Continue planning' : 'Edit my plan'} secondary onPress={() => draft ? setPaused(false) : start('manual')} />}
          </>}
        </>}
        {!editing && <View style={{ marginTop: plan ? 12 : 4, borderTopWidth: 0.5, borderColor: colors.border }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Due today" onPress={() => router.push(dueTasksHref)}
            style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 52, gap: 12 }}>
            <PlanningText size={13} muted style={{ flex: 1 }}>View due and overdue tasks</PlanningText><ChevronRight size={16} color={colors.mutedForeground} />
          </Pressable>
        </View>}
      </Animated.View>
    </ScrollView>
    {footerVisible && draft && <Animated.View key={step} entering={entrance} style={{ gap: 12, paddingHorizontal: 28, paddingTop: 12, paddingBottom: keyboardVisible ? 16 : reserve + 20,
      maxWidth: 640, width: '100%', alignSelf: 'center' }}>
      {errorNotice}
      {saveVisible && <PlanningButton label={query.save.isPending ? 'Saving your day…' : draft.pendingSave ? 'Retry saving my day' : 'Save my day'}
            disabled={query.save.isPending || draft.unresolved.length > 0 || draft.items.some((item) => item.input.kind === 'new' && !item.input.title.trim())}
            onPress={() => void save()} />}
      {captureVisible && <PlanningCaptureActions text={draft.text} voice={voice} busy={interpretation.isPending} locked={locked}
          progress={reviewProgress} onStop={stopReview} canUndoClear={clearedText !== null} onClear={clearText} onUndoClear={undoClear}
          onMic={() => {
            Keyboard.dismiss();
            if (!voice.recording && !voice.opening && !voice.stopping) {
              const text = field.current?.read() ?? draft.text;
              local.update((old) => old ? { ...old, text } : old);
              setTypeImmediately(false);
            }
            if (voice.open) voice.toggle(); else voice.openSession();
          }} onReview={() => void review()}
          onManual={() => { keepCurrentWords(); local.update((old) => old ? { ...old, stage: 'review' } : old); setPicker('tasks'); }} />}
    </Animated.View>}
  </KeyboardAvoidingView>;
}
