import * as React from 'react';
import { useWindowDimensions } from 'react-native';
import { BottomSheet, Button, Divider, Group, HStack, Image, ProgressView, RoundedRectangle, ScrollView, Spacer, Text as UIText, VStack, ZStack } from '@expo/ui/swift-ui';
import {
  accessibilityIdentifier, accessibilityLabel, buttonBorderShape, buttonStyle, contentShape, disabled, fixedSize, font, foregroundStyle, frame,
  glassEffect, lineLimit, minimumScaleFactor, multilineTextAlignment, onGeometryChange, padding, presentationDetents, presentationDragIndicator, shapes, tint,
} from '@/lib/ui/modifiers';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DECISION_SKIP, aboutDecision, answeredCount, applyDecisionChange, decisionAnswer, decisionEntries, decisionReport, decisionSendLabel, markDecision,
  nextOpenEntry, pendingChanges, revertDecisionChange, type DecisionEntry, type DecisionSet, type DecisionTaskApi,
} from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import { tasksApi } from '@/api/tasks';
import { commentsApi } from '@/api/comments';
import { savedFor, useDecisionStore, type DecisionView, type SavedDecisions } from '@/stores/decisionStore';
import { useSheetStore } from '@/stores/sheetStore';
import { ACCENT } from './lucidChatShared';
import type { LucidComposerHandle } from './LucidComposer';

type Scheme = 'dark' | 'light';
const warningColor = (scheme: Scheme) => (scheme === 'dark' ? '#FFD60A' : '#8A5A00');
const secondary = () => foregroundStyle({ type: 'hierarchical', style: 'secondary' });
/** Text the person has to judge is never cut off. */
const whole = () => fixedSize({ horizontal: false, vertical: true });
const leading = () => frame({ maxWidth: Infinity, alignment: 'leading' });
/** A card above the composer, as wide as the composer. */
const card = () => [
  leading(), padding({ all: 14 }), glassEffect({ glass: { variant: 'regular' }, shape: 'roundedRectangle', cornerRadius: 28 }),
  padding({ horizontal: 8, bottom: 8 }),
];
const tasks = (count: number) => `${count} ${count === 1 ? 'task' : 'tasks'}`;

interface ChatValue {
  conversation: string;
  /** Every set this conversation has received. */
  sets: DecisionSet[];
  composerRef?: React.RefObject<LucidComposerHandle | null>;
  /** Puts the composer back on screen, because the cards dock on it. */
  onOpen?: () => void;
  /** The chat's own send. */
  onSubmit?: (text: string) => void;
  /** Why a message cannot go now, or nothing when it can. */
  ready?: () => Promise<string | undefined>;
}
const Chat = React.createContext<ChatValue>({ conversation: '', sets: [] });

export function DecisionProvider({ conversation, sets, composerRef, onOpen, onSubmit, ready, children }: ChatValue & { children: React.ReactNode }) {
  const value = React.useMemo(() => ({ conversation, sets, composerRef, onOpen, onSubmit, ready }),
    [conversation, sets, composerRef, onOpen, onSubmit, ready]);
  return <Chat.Provider value={value}>{children}</Chat.Provider>;
}

function useCurrent() {
  const { conversation, sets } = React.useContext(Chat);
  const view = useDecisionStore(state => state.views[conversation]);
  const set = view ? sets.find(candidate => candidate.id === view.setId) : undefined;
  const saved = useDecisionStore(state => savedFor(state.saved, set?.id ?? ''));
  const entries = set ? decisionEntries(set) : [];
  const index = Math.max(0, entries.findIndex(entry => entry.key === view?.key));
  const entry: DecisionEntry | undefined = entries[index];
  return {
    view, set, saved, entries, index, entry,
    show: (next: DecisionView | undefined) => useDecisionStore.getState().show(conversation, next),
  };
}

/** What the composer shows and sends while a card is in front of the person. */
export function useDecisionComposer(conversation: string, sets: DecisionSet[]) {
  const view = useDecisionStore(state => state.views[conversation]);
  const set = sets.find(candidate => candidate.id === view?.setId);
  const entry = set && view?.mode === 'question' ? decisionEntries(set).find(candidate => candidate.key === view.key) : undefined;
  return {
    /** A card sits where the floating buttons are. */
    cardOpen: !!set && view?.mode !== 'back',
    placeholder: entry ? 'Ask about this question' : undefined,
    prepare(text: string) {
      if (!set || view?.mode === 'back') return text;
      // The card steps out of the way of the reply. A question keeps a way back to it.
      useDecisionStore.getState().show(conversation, entry ? { setId: set.id, mode: 'back', key: entry.key } : undefined);
      return entry ? aboutDecision(entry.item.title, text) : text;
    },
  };
}

/** The one button treatment. `fill` is for buttons sharing a row, which all take the tallest one's height. */
function Wide({ label, onPress, id, prominent = false, off = false, checked = false, busy = false, fill = false }: {
  label: string; onPress: () => void; id: string; prominent?: boolean; off?: boolean; checked?: boolean; busy?: boolean; fill?: boolean;
}) {
  return (
    <Button onPress={onPress} modifiers={[buttonStyle(prominent ? 'glassProminent' : 'glass'), ...(prominent ? [tint(ACCENT)] : []), disabled(off),
      accessibilityLabel(checked ? `${label}, chosen` : label), accessibilityIdentifier(id)]}>
      <HStack spacing={4} modifiers={[frame({ maxWidth: Infinity, minHeight: 28, ...(fill ? { maxHeight: Infinity } : {}) }), contentShape(shapes.rectangle())]}>
        {busy ? <ProgressView /> : null}
        {checked ? <Image systemName="checkmark" size={12} /> : null}
        {/* The checkmark takes room, so a short label shrinks a little instead of breaking in two. */}
        <UIText modifiers={[font({ size: 16, weight: 'semibold' }), multilineTextAlignment('center'),
          ...(checked && label.length <= 11 ? [lineLimit(1), minimumScaleFactor(0.7)] : []), whole()]}>{label}</UIText>
      </HStack>
    </Button>
  );
}

function IconButton({ symbol, label, onPress, id }: {
  symbol: 'chevron.left' | 'info' | 'xmark'; label: string; onPress: () => void; id: string;
}) {
  return (
    <Button onPress={onPress} modifiers={[buttonStyle('glass'), buttonBorderShape('circle'), accessibilityLabel(label), accessibilityIdentifier(id)]}>
      <Image systemName={symbol} size={15} modifiers={[frame({ width: 22, height: 22 })]} />
    </Button>
  );
}

function Warning({ text, scheme }: { text: string; scheme: Scheme }) {
  return (
    <HStack alignment="top" spacing={8} modifiers={[leading()]}>
      <Image systemName="exclamationmark.triangle.fill" size={14} color={warningColor(scheme)} />
      <UIText modifiers={[font({ size: 14 }), whole()]}>{text}</UIText>
    </HStack>
  );
}

/**
 * Content takes the height it needs up to `limit`, and scrolls beyond that. New `content` starts at
 * the top without forgetting the last height, so the card does not jump between questions.
 */
function Capped({ limit, spacing, content, children }: { limit: number; spacing: number; content: string; children: React.ReactNode }) {
  const [height, setHeight] = React.useState(limit);
  return (
    <ScrollView key={content} modifiers={[frame({ height: Math.min(height, limit) })]}>
      <VStack alignment="leading" spacing={spacing} modifiers={[leading(), onGeometryChange(({ height: measured }) => {
        if (measured > 0) setHeight(previous => Math.abs(previous - measured) > 1 ? measured : previous);
      })]}>
        {children}
      </VStack>
    </ScrollView>
  );
}

/** Tasks closed from these cards, which Reopen can put back. */
const closedHere = (saved: SavedDecisions) => saved.state.applied.filter(key => key in saved.before);
const without = <T,>(values: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(values).filter(([entry]) => entry !== key));
const fail = (setId: string, key: string, error: unknown) => useDecisionStore.getState().update(setId, current => ({
  ...current, failed: { ...current.failed, [key]: error instanceof Error ? error.message : 'This change did not save.' },
}));
/** An account switch part way through must not carry on under the next account. */
const accountGuard = () => {
  const { account } = useDecisionStore.getState();
  return () => useDecisionStore.getState().account !== account;
};

const taskApi: DecisionTaskApi = {
  get: id => tasksApi.get(id),
  complete: (id, state) => tasksApi.complete(id, state),
  setStatus: (id, status) => tasksApi.update(id, { status }),
  comments: id => commentsApi.list(id),
  // The reason comes from an agent, so a mention in it must not start more agent work.
  addComment: (id, content) => commentsApi.create(id, content, uuidv7(), undefined, false),
};

/** The way in, inside the reply that sent the set. */
export function DecisionSummary({ sets, scheme }: { sets: DecisionSet[]; scheme: Scheme }) {
  return <>{sets.map(set => <SummaryCard key={set.id} set={set} scheme={scheme} />)}</>;
}

function SummaryCard({ set, scheme }: { set: DecisionSet; scheme: Scheme }) {
  const { conversation, composerRef, onOpen } = React.useContext(Chat);
  const saved = useDecisionStore(state => savedFor(state.saved, set.id));
  const busy = useDecisionStore(state => !!state.running[set.id]);
  const queryClient = useQueryClient();
  const entries = decisionEntries(set);
  const closed = closedHere(saved);
  const line = saved.sent
    ? closed.length ? `Answers sent. ${tasks(closed.length)} closed.` : 'Answers sent.'
    : closed.length ? `${tasks(closed.length)} closed. Your answers are not sent yet.` : 'Nothing changes until you send your answers.';
  const open = () => {
    // The card docks on the composer. With the composer scrolled away or the keyboard up the card
    // would not be on screen, and the tap would look dead.
    composerRef?.current?.dismissKeyboard();
    onOpen?.();
    const next = nextOpenEntry(entries, saved.state);
    useDecisionStore.getState().show(conversation, saved.sent || busy || next === undefined
      ? { setId: set.id, mode: 'answers' }
      : { setId: set.id, mode: 'question', key: entries[next]!.key });
  };
  const reopen = () => useDecisionStore.getState().run(set.id, async () => {
    const stopped = accountGuard();
    try {
      for (const { key, item } of entries.filter(entry => closed.includes(entry.key))) {
        try {
          if (!await revertDecisionChange(item.taskId!, saved.before[key], taskApi, stopped)) return;
          useDecisionStore.getState().update(set.id, current => ({ ...current,
            state: { ...current.state, applied: current.state.applied.filter(entry => entry !== key) },
            before: without(current.before, key), failed: without(current.failed, key) }));
        } catch (error) { fail(set.id, key, error); }
      }
    } finally { void queryClient.invalidateQueries(); }
  });
  return (
    <VStack alignment="leading" spacing={12} modifiers={[padding({ all: 16 }), leading(),
      glassEffect({ glass: { variant: 'regular' }, shape: 'roundedRectangle', cornerRadius: 22 })]}>
      <UIText modifiers={[font({ size: 17, weight: 'semibold' })]}>{`${entries.length} ${entries.length === 1 ? 'question' : 'questions'} for you`}</UIText>
      <UIText modifiers={[font({ size: 14 }), secondary(), whole()]}>{line}</UIText>
      {entries.filter(entry => closed.includes(entry.key) && saved.failed[entry.key]).map(entry => (
        <Warning key={entry.key} scheme={scheme} text={`${entry.item.title}: ${saved.failed[entry.key]}`} />
      ))}
      <Wide prominent id={`decisions-open-${set.id}`} onPress={open}
        label={saved.sent ? 'See answers' : answeredCount(set, saved.state) ? 'Continue' : 'Answer'} />
      {closed.length ? (
        <Wide id={`decisions-reopen-${set.id}`} label={`Reopen ${tasks(closed.length)}`} off={busy} busy={busy} onPress={() => void reopen()} />
      ) : null}
    </VStack>
  );
}

/** Record an answer and move to the next unanswered question, or to the answers. */
function useChoose() {
  const { set, entries, index, entry, show } = useCurrent();
  return (choiceId: string) => {
    if (!set || !entry) return;
    const store = useDecisionStore.getState();
    if (store.running[set.id]) return;
    const state = markDecision(savedFor(store.saved, set.id).state, entry.key, choiceId);
    store.update(set.id, current => ({ ...current, state, failed: without(current.failed, entry.key), ...(current.sent ? { unsent: true } : {}) }));
    const next = nextOpenEntry(entries, state, index + 1);
    show(next === undefined ? { setId: set.id, mode: 'answers' } : { setId: set.id, mode: 'question', key: entries[next]!.key });
  };
}

/** The group's choices with Skip between them. A closed task keeps its answer. */
function Choices({ entry, saved, onChoose, prefix }: {
  entry: DecisionEntry; saved: SavedDecisions; onChoose: (id: string) => void; prefix: string;
}) {
  const { key, group, item } = entry;
  const chosen = saved.state.marks[key];
  const closed = saved.state.applied.includes(key);
  const button = (id: string, label: string) => (
    <Wide key={id} fill id={`${prefix}-choice-${id}`} label={label} checked={chosen === id} off={closed}
      prominent={(chosen ?? item.suggested) === id} onPress={() => onChoose(id)} />
  );
  const row = (children: React.ReactNode) => <HStack spacing={8} modifiers={[whole()]}>{children}</HStack>;
  const skip = button(DECISION_SKIP, 'Skip');
  const [first, second, third] = group.choices.map(choice => button(choice.id, choice.label));
  return (
    <VStack alignment="leading" spacing={8} modifiers={[leading()]}>
      {third ? <>{row([first, second, third])}{row(skip)}</> : row([first, skip, second])}
      {closed ? <UIText modifiers={[font({ size: 13 }), secondary(), whole()]}>This task is already closed.</UIText> : null}
    </VStack>
  );
}

function QuestionCard({ scheme }: { scheme: Scheme }) {
  const { view, set, saved, entries, index, entry, show } = useCurrent();
  const choose = useChoose();
  const textLimit = Math.round(useWindowDimensions().height * 0.34);
  if (!view || !set || !entry) return null;
  const { item } = entry;
  const go = (key: string) => show({ setId: set.id, mode: 'question', key });
  return (
    <VStack alignment="leading" spacing={12} modifiers={card()}>
      <HStack spacing={8}>
        {index > 0 ? <IconButton symbol="chevron.left" label="Previous question" id="decisions-previous" onPress={() => go(entries[index - 1]!.key)} /> : null}
        <Button onPress={() => show({ setId: set.id, mode: 'answers' })} modifiers={[buttonStyle('glass'),
          accessibilityLabel(`Question ${index + 1} of ${entries.length}. See your answers`), accessibilityIdentifier('decisions-position')]}>
          <HStack spacing={5} modifiers={[frame({ height: 22 })]}>
            <UIText modifiers={[font({ size: 14, weight: 'medium' })]}>{`${index + 1} of ${entries.length}`}</UIText>
            <Image systemName="chevron.down" size={10} />
          </HStack>
        </Button>
        <Spacer />
        {item.taskId || item.detail ? <IconButton symbol="info" label="Details" id="decisions-info" onPress={() => show({ ...view, detail: true })} /> : null}
        <IconButton symbol="xmark" label="Close" id="decisions-hide" onPress={() => show(undefined)} />
      </HStack>
      <Capped content={entry.key} limit={textLimit} spacing={12}>
        <UIText modifiers={[font({ size: 20, weight: 'bold' }), whole()]}>{item.title}</UIText>
        {item.reason ? <UIText modifiers={[font({ size: 15 }), secondary(), whole()]}>{item.reason}</UIText> : null}
        {item.warning ? <Warning text={item.warning} scheme={scheme} /> : null}
      </Capped>
      <VStack spacing={0} modifiers={[padding({ top: 4 })]}>
        <Choices entry={entry} saved={saved} onChoose={choose} prefix="decisions" />
      </VStack>
    </VStack>
  );
}

/** Every question with its answer, and the one button that sends them. */
function AnswersCard({ scheme }: { scheme: Scheme }) {
  const { conversation, onSubmit, ready } = React.useContext(Chat);
  const { set, saved, entries, show } = useCurrent();
  const busy = useDecisionStore(state => !!state.running[set?.id ?? '']);
  const queryClient = useQueryClient();
  const [problem, setProblem] = React.useState<string>();
  const listLimit = Math.round(useWindowDimensions().height * 0.32);
  if (!set) return null;
  const sendable = !saved.sent || !!saved.unsent;

  // Close the tasks first, then report. Each result is saved as it happens, so leaving halfway
  // forgets nothing, and nothing is sent unless every close succeeded.
  const send = () => useDecisionStore.getState().run(set.id, async () => {
    if (!onSubmit) return;
    const stopped = accountGuard();
    const current = () => savedFor(useDecisionStore.getState().saved, set.id);
    setProblem(undefined);
    const blocked = await ready?.();
    if (blocked) { setProblem(blocked); return; }
    const changes = pendingChanges(set, current().state);
    let failed = false;
    try {
      for (const change of changes) {
        try {
          const result = await applyDecisionChange(change, taskApi, stopped);
          if (!result) return;
          useDecisionStore.getState().update(set.id, saving => ({ ...saving,
            state: { ...saving.state, applied: [...saving.state.applied, change.key] },
            failed: without(saving.failed, change.key),
            before: result.before ? { ...saving.before, [change.key]: result.before } : saving.before }));
        } catch (error) { failed = true; fail(set.id, change.key, error); }
      }
    } finally { if (changes.length) void queryClient.invalidateQueries(); }
    if (failed || stopped()) return;
    onSubmit(decisionReport(set, current().state));
    useDecisionStore.getState().update(set.id, saving => ({ ...saving, sent: true, unsent: false }));
    if (useDecisionStore.getState().views[conversation]?.setId === set.id) show(undefined);
  });

  return (
    <VStack alignment="leading" spacing={8} modifiers={card()}>
      <HStack>
        <UIText modifiers={[font({ size: 20, weight: 'bold' })]}>Your answers</UIText>
        <Spacer />
        <IconButton symbol="xmark" label="Close" id="decisions-hide" onPress={() => show(undefined)} />
      </HStack>
      <Capped content={set.id} limit={listLimit} spacing={0}>
        {entries.map((entry, index) => {
          const answer = decisionAnswer(entry, saved.state);
          const label = answer?.label ?? 'Not answered';
          const failure = saved.failed[entry.key];
          return (
            <React.Fragment key={entry.key}>
              {index ? <Divider /> : null}
              <Button onPress={() => show({ setId: set.id, mode: 'question', key: entry.key })} modifiers={[buttonStyle('plain'), disabled(busy),
                accessibilityLabel([entry.item.title, label, failure].filter(Boolean).join('. ')), accessibilityIdentifier(`decisions-row-${entry.key}`)]}>
                <VStack alignment="leading" spacing={2} modifiers={[frame({ maxWidth: Infinity, minHeight: 40, alignment: 'leading' }), contentShape(shapes.rectangle())]}>
                  <HStack alignment="firstTextBaseline" spacing={10}>
                    <UIText modifiers={[font({ size: 15 }), lineLimit(1)]}>{entry.item.title}</UIText>
                    <Spacer minLength={8} />
                    <UIText modifiers={[font({ size: 15, weight: 'semibold' }), sendable && answer?.closes ? foregroundStyle(ACCENT) : secondary(),
                      multilineTextAlignment('trailing'), whole()]}>{label}</UIText>
                    <Image systemName="chevron.right" size={11} modifiers={[foregroundStyle({ type: 'hierarchical', style: 'tertiary' })]} />
                  </HStack>
                  {failure ? <UIText modifiers={[font({ size: 13 }), foregroundStyle(warningColor(scheme)), whole()]}>{failure}</UIText> : null}
                </VStack>
              </Button>
            </React.Fragment>
          );
        })}
      </Capped>
      {problem ? <Warning text={problem} scheme={scheme} /> : null}
      {sendable ? (
        <Wide prominent id="decisions-send" label={decisionSendLabel(set, saved.state)} busy={busy}
          off={busy || !answeredCount(set, saved.state)} onPress={() => void send()} />
      ) : null}
    </VStack>
  );
}

/** The card above the composer, or what stands in for it while the person types or reads a reply. */
export function DecisionDock({ scheme, keyboardUp }: { scheme: Scheme; keyboardUp: boolean }) {
  const { composerRef, onOpen } = React.useContext(Chat);
  const { view, set, entries, index, entry, show } = useCurrent();
  if (!view || !set || !entry) return null;

  if (view.mode === 'back') {
    const label = `Back to question ${index + 1} of ${entries.length}`;
    return (
      <HStack spacing={8} modifiers={[frame({ maxWidth: Infinity }), padding({ horizontal: 8, bottom: 8 })]}>
        <Button onPress={() => { composerRef?.current?.dismissKeyboard(); onOpen?.(); show({ ...view, mode: 'question' }); }}
          modifiers={[buttonStyle('glass'), accessibilityLabel(label), accessibilityIdentifier('decisions-back')]}>
          <HStack spacing={8} modifiers={[frame({ minHeight: 26 })]}>
            <UIText modifiers={[font({ size: 15, weight: 'semibold' })]}>{label}</UIText>
            <Image systemName="chevron.up" size={11} />
          </HStack>
        </Button>
        <IconButton symbol="xmark" label="Close" id="decisions-hide" onPress={() => show(undefined)} />
      </HStack>
    );
  }

  // There is no room for a card above the keyboard. A question leaves a quote of itself, because
  // what is typed goes with it.
  if (keyboardUp) {
    if (view.mode !== 'question') return null;
    return (
      <HStack spacing={10} modifiers={[padding({ horizontal: 14, vertical: 10 }),
        glassEffect({ glass: { variant: 'regular' }, shape: 'roundedRectangle', cornerRadius: 22 }), padding({ horizontal: 8, bottom: 8 })]}>
        <RoundedRectangle cornerRadius={2} modifiers={[foregroundStyle(ACCENT), frame({ width: 3, height: 34 })]} />
        <VStack alignment="leading" spacing={1}>
          <UIText modifiers={[font({ size: 12, weight: 'medium' }), foregroundStyle(ACCENT)]}>Asking about</UIText>
          <UIText modifiers={[font({ size: 14 }), lineLimit(2), whole()]}>{entry.item.title}</UIText>
        </VStack>
        <Spacer minLength={4} />
        <IconButton symbol="xmark" label="Ask without this question" id="decisions-unquote" onPress={() => show(undefined)} />
      </HStack>
    );
  }

  return view.mode === 'answers' ? <AnswersCard key={set.id} scheme={scheme} /> : <QuestionCard scheme={scheme} />;
}

/** The full task, with the same choices floating over the text. */
function Detail({ scheme }: { scheme: Scheme }) {
  const { view, saved, entries, index, entry, show } = useCurrent();
  const choose = useChoose();
  const taskId = entry?.item.taskId;
  const task = useQuery({ queryKey: ['decision-task', taskId], queryFn: () => tasksApi.get(taskId!), enabled: !!taskId });
  const comments = useQuery({ queryKey: ['decision-comments', taskId], queryFn: () => commentsApi.list(taskId!), enabled: !!taskId });
  if (!view || !entry) return null;
  const { item } = entry;
  const close = () => show({ ...view, detail: false });
  return (
    <ZStack alignment="bottom">
      <VStack spacing={0}>
        <HStack modifiers={[padding({ top: 18, horizontal: 18, bottom: 8 })]}>
          <UIText modifiers={[font({ size: 17, weight: 'semibold' })]}>{`${index + 1} of ${entries.length}`}</UIText>
          <Spacer />
          <IconButton symbol="xmark" label="Close details" id="decisions-detail-dismiss" onPress={close} />
        </HStack>
        <ScrollView>
          <VStack alignment="leading" spacing={12} modifiers={[padding({ horizontal: 18, bottom: 150 }), leading()]}>
            <UIText modifiers={[font({ size: 22, weight: 'bold' })]}>{task.data?.title ?? item.title}</UIText>
            {task.data ? <UIText modifiers={[font({ size: 13 }), secondary()]}>{`Status: ${task.data.status.replace('_', ' ')}`}</UIText> : null}
            {item.reason ? <UIText modifiers={[font({ size: 15 })]}>{item.reason}</UIText> : null}
            {item.warning ? <Warning text={item.warning} scheme={scheme} /> : null}
            {item.detail ? <UIText modifiers={[font({ size: 15 })]}>{item.detail}</UIText> : null}
            {taskId && task.isPending ? <ProgressView /> : null}
            {task.isError || comments.isError ? <>
              <UIText modifiers={[font({ size: 14 }), secondary()]}>Couldn’t load the whole task.</UIText>
              <Wide id="decisions-retry" label="Try again" onPress={() => { void task.refetch(); void comments.refetch(); }} />
            </> : null}
            {task.data ? <>
              <UIText modifiers={[font({ size: 13 }), secondary()]}>Description</UIText>
              <UIText modifiers={[font({ size: 15 })]}>{task.data.description?.trim() || 'No description.'}</UIText>
            </> : null}
            {comments.data ? <>
              <UIText modifiers={[font({ size: 13 }), secondary()]}>{comments.data.length ? 'Comments' : 'No comments.'}</UIText>
              {comments.data.map(comment => <UIText key={comment.id} modifiers={[font({ size: 15 })]}>{comment.content}</UIText>)}
            </> : null}
            {task.data ? (
              <Wide id="decisions-open-task" label="Open full task" onPress={() => {
                const opened = task.data;
                close();
                // Wait for this sheet to leave before the task sheet is presented.
                setTimeout(() => useSheetStore.getState().openSheet(opened), 450);
              }} />
            ) : null}
          </VStack>
        </ScrollView>
      </VStack>
      <VStack spacing={0} modifiers={[padding({ horizontal: 16, bottom: 24 })]}>
        <Choices entry={entry} saved={saved} onChoose={choose} prefix="decisions-detail" />
      </VStack>
    </ZStack>
  );
}

export function DecisionDetails({ scheme }: { scheme: Scheme }) {
  const { view, entry, show } = useCurrent();
  const shown = !!entry && view?.mode === 'question' && !!view.detail;
  return (
    <BottomSheet isPresented={shown} onIsPresentedChange={(presented) => { if (!presented && view?.detail) show({ ...view, detail: false }); }}>
      <Group modifiers={[presentationDetents(['large']), presentationDragIndicator('visible')]}>
        {shown ? <Detail scheme={scheme} /> : <Spacer />}
      </Group>
    </BottomSheet>
  );
}
