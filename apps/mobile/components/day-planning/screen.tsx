import * as React from 'react';
import { ActivityIndicator, Alert, Keyboard, ScrollView, View } from 'react-native';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from 'expo-router/react-navigation';
import { useAuth, useUser } from '@clerk/clerk-expo';
import { useMutation, useQuery } from '@tanstack/react-query';
import { uuidv7 } from 'uuidv7';
import { PlanDateSchema, type DayPlanItem, type PlanTask } from '@lucidity/shared';
import { dayPlansApi, PlanningUnavailableError } from '@/api/day-plans';
import { getApiUrl } from '@/api/client';
import { tasksApi } from '@/api/tasks';
import { useDayPlan, usePlanningDay } from '@/hooks/useDayPlan';
import { useDayPlanDraft } from '@/hooks/useDayPlanDraft';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { useBarReserve } from '@/components/tabbar/chrome';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useSheetStore } from '@/stores/sheetStore';
import { beginPlanDraft, addDraftTask, draftItemKey, preparePlanSave, reviewPlanDraft, type PlanDraft } from '@/lib/day-plan-draft';
import { COLORS } from '@/lib/theme';
import { PlanningActions, PlanningButton, PlanningText } from './controls';
import { PlanningWelcome } from './welcome';
import { PlanningCapture } from './capture';
import { PlanningReview, type PlanningReviewHandle } from './review';
import { PlanningSaved } from './saved-plan';
import { PlanningTaskPicker } from './task-picker';
import type { PlanningFieldHandle } from './field';

export function DayPlanningScreen({ legacyFallback }: { legacyFallback?: React.ReactNode }) {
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
    owner={userId} historical={date !== day.date && !draftDay} legacyFallback={legacyFallback}
    onEditing={onEditing} onRetryStorage={() => setAttempt((value) => value + 1)} />;
}

function PlanningSession({ date, timeZone, owner, historical, legacyFallback, onEditing, onRetryStorage }: {
  date: string; timeZone: string; owner: string; historical: boolean; legacyFallback?: React.ReactNode;
  onEditing: (editing: boolean) => void; onRetryStorage: () => void;
}) {
  const router = useRouter();
  const query = useDayPlan(date);
  const local = useDayPlanDraft(JSON.stringify([getApiUrl(), owner, date]));
  const { draft } = local;
  const focused = useIsFocused();
  const { user } = useUser();
  const field = React.useRef<PlanningFieldHandle>(null);
  const pickerField = React.useRef<PlanningFieldHandle>(null);
  const reviewFields = React.useRef<PlanningReviewHandle>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');
  const [searchTerm, setSearchTerm] = React.useState('');
  const [resolving, setResolving] = React.useState<string | null>(null);
  const [openingTask, setOpeningTask] = React.useState(false);
  const scroller = React.useRef<ScrollView>(null);
  const pickerTop = React.useRef(0);
  const saving = React.useRef(false);
  const plan = query.data?.plan ?? null;
  const locked = query.save.isPending || !!draft?.pendingSave;
  React.useEffect(() => onEditing(!!draft), [draft, onEditing]);
  const voice = useVoiceInput({ enabled: focused && !historical, rollOverAtCap: true, onFinal: (words) => {
    const old = local.current.current;
    if (!old) return;
    const text = [(field.current?.read() ?? old.text).trim(), words].filter(Boolean).join('\n');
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
    queryFn: ({ signal }) => dayPlansApi.search(searchTerm, signal), enabled: draft?.stage === 'review', staleTime: 15_000, retry: false });
  const interpretation = useMutation({ mutationFn: dayPlansApi.interpret });

  const start = (mode: 'voice' | 'type' | 'manual') => {
    setError(null);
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
    setResolving(null); setSearch(''); pickerField.current?.write('');
  };
  const addNew = (raw: string) => {
    const title = raw.trim();
    if (!title || title.length > 500) { setError('Use a task title of 1 to 500 characters.'); return; }
    if ((local.current.current?.items.length ?? 0) >= 30) { setError('This plan has 30 tasks. Remove one before adding another.'); return; }
    local.update((old) => old ? { ...old, pendingSave: null,
      unresolved: old.unresolved.filter((words) => words !== resolving),
      items: [...old.items, { input: { kind: 'new', taskId: uuidv7(), title, focus: false }, task: null }] } : old);
    setResolving(null); setSearch(''); pickerField.current?.write(''); Keyboard.dismiss();
  };
  const review = async () => {
    if (interpretation.isPending) return;
    const old = local.current.current;
    if (!old) return;
    const next = { ...old, text: field.current?.read() ?? old.text };
    local.update(next); Keyboard.dismiss(); setError(null);
    try {
      const result = await interpretation.mutateAsync(next.text);
      local.update(reviewPlanDraft(next, result, uuidv7));
      scroller.current?.scrollTo({ y: 0, animated: true });
    } catch (failure) { setError((failure as Error).message); }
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
      voice.closeSession(); local.update(null); setError(null); void query.refetch();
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

  const previous = query.data?.previous;
  const unfinished = previous?.items.filter((item) => item.task && !item.task.completed &&
    !draft?.items.some((row) => draftItemKey(row) === `${item.taskId}:${item.occurrenceId ?? ''}`)) ?? [];
  const hour = new Date().getHours();
  const greeting = `${hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'}${user?.firstName ? `, ${user.firstName}` : ''}.`;
  const { colorScheme } = useColorScheme();
  const reserve = useBarReserve() + 32;
  const background = COLORS[colorScheme].background;
  const loading = !local.loaded || (query.data === undefined && !draft);
  if (query.error instanceof PlanningUnavailableError && legacyFallback) return legacyFallback;

  return <View style={{ flex: 1, backgroundColor: background }}>
    <Stack.Screen options={{ title: historical ? 'Previous plan' : 'My day', headerLargeTitleEnabled: false }} />
    <ScrollView ref={scroller} contentInsetAdjustmentBehavior="automatic" automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ flexGrow: 1, padding: 24, paddingBottom: reserve + 16, gap: 20, maxWidth: 640, width: '100%', alignSelf: 'center' }}>
      <PlanningText size={13} muted>{new Date(`${date}T12:00:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' }).toUpperCase()}</PlanningText>
      {loading ? <View style={{ gap: 16 }}>
        {query.error || local.error ? <>
          <PlanningText>{local.error ?? query.error!.message}</PlanningText>
          <PlanningButton label="Try again" onPress={() => { if (!local.loaded) onRetryStorage(); else void query.refetch(); }} />
        </> : <><ActivityIndicator /><PlanningText muted>Opening your day…</PlanningText></>}
      </View> : <>
        {(error || local.error || query.error) && <PlanningText>{error ?? local.error ?? query.error!.message}</PlanningText>}
        {!draft && !plan && !historical && <PlanningWelcome greeting={greeting} previousCount={unfinished.length}
          onSpeak={() => start('voice')} onType={() => start('type')} onManual={() => start('manual')} />}
        {!draft && !plan && historical && <PlanningText muted>No saved plan for this day.</PlanningText>}
        {draft?.stage === 'capture' && <PlanningCapture text={draft.text} fieldRef={field} voice={voice} busy={interpretation.isPending} locked={locked}
          onChange={(text) => local.update((old) => old ? { ...old, text } : old)}
          onMic={() => voice.open ? voice.toggle() : voice.openSession()} onReview={() => void review()}
          onManual={() => { voice.closeSession(); change({ ...draft, text: field.current?.read() ?? draft.text, stage: 'review' }); }} />}
        {draft?.stage === 'review' && <>
          <PlanningReview ref={reviewFields} draft={draft} locked={locked} onChange={change} previous={unfinished} onAdd={add}
            onCapture={() => start('type')} onResolve={(words) => {
              setResolving(words); setSearch(words); pickerField.current?.write(words);
              scroller.current?.scrollTo({ y: pickerTop.current, animated: true });
            }} />
          <View onLayout={(event) => { pickerTop.current = event.nativeEvent.layout.y; }}>
            {!!resolving && <PlanningText muted>{`Choosing a task for: ${resolving}`}</PlanningText>}
            <PlanningTaskPicker field={pickerField} query={search} onQuery={setSearch} tasks={candidates.data ?? []} busy={candidates.isFetching}
              error={candidates.error?.message ?? null} locked={locked} onAdd={add} onNew={addNew} onRetry={() => void candidates.refetch()} />
          </View>
          <PlanningText size={13} muted>New tasks go to Inbox. Your existing deadlines stay as they are.</PlanningText>
          <PlanningButton label={query.save.isPending ? 'Saving your day…' : draft.pendingSave ? 'Retry saving my day' : 'Save my day'}
            disabled={query.save.isPending || draft.unresolved.length > 0 || draft.items.some((item) => item.input.kind === 'new' && !item.input.title.trim())}
            onPress={() => void save()} />
        </>}
        {!draft && plan && <PlanningSaved plan={plan} historical={historical} busy={query.completion.isPending || openingTask}
          onEdit={() => start('manual')} onOpen={(item) => void open(item)} onToggle={(item) => {
            setError(null); query.completion.mutate(item, { onError: (failure) => setError(failure.message) });
          }} />}
        {draft && <PlanningButton label="Discard draft" secondary disabled={query.save.isPending || interpretation.isPending} onPress={discard} />}
        {!draft && previous && <PlanningButton label="Previous plan" secondary onPress={() => router.push({ pathname: '/(tabs)/(dashboard)/plan', params: { date: previous.date } })} />}
      </>}
      <PlanningActions>
        <PlanningButton label="Today’s tasks" secondary onPress={() => router.push('/(tabs)/(dashboard)/today')} />
        <PlanningButton label="Open Deck" secondary onPress={() => router.push('/(tabs)/(dashboard)/deck')} />
      </PlanningActions>
    </ScrollView>
  </View>;
}
