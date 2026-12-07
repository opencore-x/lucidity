import * as React from 'react';
import { useWindowDimensions } from 'react-native';
import { BottomSheet, Button, Group, HStack, Image, Menu, ProgressView, ScrollView, Spacer, Text as UIText, VStack, ZStack } from '@expo/ui/swift-ui';
import {
  accessibilityIdentifier, accessibilityLabel, buttonStyle, contentShape, controlSize, disabled, fixedSize, font, foregroundStyle, frame,
  glassEffect, lineLimit, multilineTextAlignment, onGeometryChange, padding, presentationDetents, presentationDragIndicator, shapes,
} from '@/lib/ui/modifiers';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DECISION_SKIP, aboutDecision, applyDecisionChange, decisionKey, decisionPlaceholder, decisionReport, groupProgress, markDecision, nextUndecided, pendingChanges,
  revertDecisionChange, undoDecision, type DecisionChoice, type DecisionGroup, type DecisionItem, type DecisionSet, type DecisionTaskApi,
} from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import { tasksApi } from '@/api/tasks';
import { commentsApi } from '@/api/comments';
import { savedFor, useDecisionStore, type DecisionView } from '@/stores/decisionStore';
import { useSheetStore } from '@/stores/sheetStore';
import type { LucidComposerHandle } from './LucidComposer';

const MUTED = '#8E8E93';
const warningColor = (scheme: 'dark' | 'light') => (scheme === 'dark' ? '#FFD60A' : '#8A5A00');
const muted = (size = 13) => [foregroundStyle(MUTED), font({ size })];
/** Text the person has to judge is never cut off. */
const whole = () => fixedSize({ horizontal: false, vertical: true });

/** The conversation a card belongs to, every set it has received, and how to make room for a card. */
type ComposerRef = React.RefObject<LucidComposerHandle | null>;
const Conversation = React.createContext<{ key: string; sets: DecisionSet[]; composerRef?: ComposerRef; onOpen?: () => void }>({ key: '', sets: [] });

export function DecisionProvider({ conversation, sets, composerRef, onOpen, children }: {
  conversation: string; sets: DecisionSet[]; composerRef: ComposerRef; onOpen: () => void; children: React.ReactNode;
}) {
  const value = React.useMemo(() => ({ key: conversation, sets, composerRef, onOpen }), [conversation, sets, composerRef, onOpen]);
  return <Conversation.Provider value={value}>{children}</Conversation.Provider>;
}

function useCurrent() {
  const { key, sets } = React.useContext(Conversation);
  const view = useDecisionStore(state => state.views[key]);
  const show = useDecisionStore(state => state.show);
  const set = view ? sets.find(candidate => candidate.id === view.setId) : undefined;
  const group = set?.groups.find(candidate => candidate.id === view?.groupId);
  const saved = useDecisionStore(state => savedFor(state.saved, set?.id ?? ''));
  const index = group ? Math.max(0, group.items.findIndex(item => item.id === view?.itemId)) : 0;
  return { key, view, set, group, saved, index, item: group?.items[index], open: (next: DecisionView | undefined) => show(key, next) };
}

/** What the composer shows and sends while a card is in front of the person. */
export function useDecisionComposer(conversation: string, sets: DecisionSet[]) {
  const view = useDecisionStore(state => state.views[conversation]);
  const group = sets.find(set => set.id === view?.setId)?.groups.find(candidate => candidate.id === view?.groupId);
  const item = view?.mode === 'card' ? group?.items.find(candidate => candidate.id === view.itemId) : undefined;
  return {
    cardOpen: !!item,
    placeholder: item ? decisionPlaceholder(item.title) : undefined,
    /** A question tucks the card away and carries what it is about. */
    prepare(text: string) {
      if (!item || !view) return text;
      useDecisionStore.getState().show(conversation, { ...view, mode: 'bar', sheet: undefined });
      return aboutDecision(item.title, text);
    },
  };
}

/** The way in: one row per group, inside the reply that sent it. */
export function DecisionSummary({ sets, scheme }: { sets: DecisionSet[]; scheme: 'dark' | 'light' }) {
  return <>{sets.map(set => <SummaryCard key={set.id} set={set} scheme={scheme} />)}</>;
}

function SummaryCard({ set }: { set: DecisionSet; scheme: 'dark' | 'light' }) {
  const { key, composerRef, onOpen } = React.useContext(Conversation);
  const saved = useDecisionStore(state => savedFor(state.saved, set.id));
  const show = useDecisionStore(state => state.show);
  const open = (group: DecisionGroup) => {
    const next = nextUndecided(group, saved.state);
    const item = group.items[next ?? 0]!;
    // The card docks on the composer. With the composer scrolled away or the keyboard up the card
    // would not be on screen, and the tap would look dead.
    composerRef?.current?.dismissKeyboard();
    onOpen?.();
    show(key, { setId: set.id, groupId: group.id, itemId: item.id, mode: 'card', sheet: next === undefined ? 'review' : undefined });
  };
  const applied = saved.state.applied.length;
  return (
    <VStack alignment="leading" spacing={10}
      modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' }), padding({ all: 14 }),
        glassEffect({ glass: { variant: 'regular' }, shape: 'roundedRectangle', cornerRadius: 20 })]}>
      <HStack>
        <UIText modifiers={muted()}>{set.title}</UIText>
        <Spacer />
        <UIText modifiers={muted()}>{applied ? `${applied} applied` : 'Nothing changed yet'}</UIText>
      </HStack>
      {set.groups.map(group => {
        const progress = groupProgress(group, saved.state);
        const action = progress.left === 0 ? 'Review' : progress.marked + progress.skipped ? 'Resume' : 'Review';
        return (
          <HStack key={group.id} spacing={12}>
            <UIText modifiers={[font({ size: 20, weight: 'bold' }), frame({ minWidth: 34, alignment: 'leading' })]}>{String(progress.total)}</UIText>
            <VStack alignment="leading" spacing={2}>
              <UIText modifiers={[font({ size: 15, weight: 'medium' })]}>{group.title}</UIText>
              <UIText modifiers={muted(12)}>
                {progress.marked + progress.skipped ? `${progress.marked} marked, ${progress.skipped} skipped` : group.summary ?? 'Not looked at'}
              </UIText>
            </VStack>
            <Spacer />
            <Button label={action} onPress={() => open(group)}
              modifiers={[buttonStyle(action === 'Resume' ? 'glassProminent' : 'glass'), accessibilityLabel(`${action} ${group.title}`),
                accessibilityIdentifier(`decisions-open-${group.id}`)]} />
          </HStack>
        );
      })}
    </VStack>
  );
}

/** `narrow` is for buttons sharing a row: a large control pads each side so much that labels were cut off. */
function Wide({ label, onPress, prominent = false, off = false, narrow = false, id }: {
  label: string; onPress: () => void; prominent?: boolean; off?: boolean; narrow?: boolean; id: string;
}) {
  return (
    <Button onPress={onPress} modifiers={[buttonStyle(prominent ? 'glassProminent' : 'glass'), controlSize(narrow ? 'regular' : 'large'), disabled(off),
      accessibilityLabel(label), accessibilityIdentifier(id)]}>
      <HStack modifiers={[frame({ maxWidth: Infinity, minHeight: narrow ? 34 : 24 }), contentShape(shapes.rectangle())]}>
        <UIText modifiers={[font({ size: narrow ? 15 : 16, weight: 'semibold' }), lineLimit(2), multilineTextAlignment('center'), whole()]}>{label}</UIText>
      </HStack>
    </Button>
  );
}

function RoundIcon({ symbol, label, onPress }: { symbol: 'list.bullet' | 'xmark'; label: string; onPress: () => void }) {
  return (
    <Button onPress={onPress} modifiers={[buttonStyle('plain'), accessibilityLabel(label)]}>
      <HStack modifiers={[frame({ width: 44, height: 44 }), contentShape(shapes.circle()),
        glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' })]}>
        <Image systemName={symbol} size={16} />
      </HStack>
    </Button>
  );
}

function Warning({ text, scheme, lines }: { text: string; scheme: 'dark' | 'light'; lines?: number }) {
  return (
    <HStack alignment="top" spacing={8} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
      <Image systemName="exclamationmark.triangle.fill" size={14} color={warningColor(scheme)} />
      <UIText modifiers={[font({ size: 14 }), lines ? lineLimit(lines) : whole()]}>{text}</UIText>
    </HStack>
  );
}

/** The group's named choices with Skip between them. The suggested one is the prominent one. */
function Choices({ group, item, onChoose, prefix }: { group: DecisionGroup; item: DecisionItem; onChoose: (id: string) => void; prefix: string }) {
  const button = (choice: DecisionChoice) => <Wide key={choice.id} narrow id={`${prefix}-${choice.id}`} label={choice.label}
    prominent={item.suggested === choice.id} onPress={() => onChoose(choice.id)} />;
  const skip = <Wide key="skip" narrow id={`${prefix}-skip`} label="Skip" onPress={() => onChoose(DECISION_SKIP)} />;
  if (group.choices.length === 3) return <VStack spacing={8}><HStack spacing={8}>{group.choices.map(button)}</HStack>{skip}</VStack>;
  const [first, second] = group.choices;
  return <HStack spacing={8}>{button(first!)}{skip}{second ? button(second) : null}</HStack>;
}

/** Mark the current item and move to the next undecided one, or to the review. */
function useChoose() {
  const { view, set, group, index, item, open } = useCurrent();
  return (choiceId: string) => {
    if (!view || !set || !group || !item) return;
    const store = useDecisionStore.getState();
    const state = markDecision(savedFor(store.saved, set.id).state, decisionKey(group.id, item.id), choiceId);
    store.update(set.id, saved => ({ ...saved, state }));
    const next = nextUndecided(group, state, index + 1);
    open(next === undefined ? { ...view, sheet: 'review' } : { ...view, itemId: group.items[next]!.id, sheet: view.sheet === 'detail' ? 'detail' : undefined });
  };
}

/** One card over the chat, or the bar it tucks into. Sits above the composer. */
export function DecisionDock({ scheme, keyboardUp }: { scheme: 'dark' | 'light'; keyboardUp: boolean }) {
  const { view, set, group, saved, index, item, open } = useCurrent();
  const choose = useChoose();
  const { composerRef } = React.useContext(Conversation);
  // The text takes the height it needs, and only an unusually long one scrolls.
  const textLimit = Math.round(useWindowDimensions().height * 0.34);
  const [textHeight, setTextHeight] = React.useState(textLimit);
  if (!view || !set || !group || !item) return null;
  const progress = groupProgress(group, saved.state);
  const mark = saved.state.marks[decisionKey(group.id, item.id)];
  const marked = mark === DECISION_SKIP ? 'Skipped' : group.choices.find(choice => choice.id === mark)?.label;

  // With the keyboard up there is no room for a card, so only the bar stays. A card that is still
  // open names its question there, because what is typed goes with it.
  if (view.mode === 'bar' || keyboardUp) {
    const asking = view.mode === 'card';
    // The words and the buttons take a row each. Side by side, the words were cut off.
    return (
      <VStack alignment="leading" spacing={10} modifiers={[padding({ all: 12 }),
        glassEffect({ glass: { variant: 'regular' }, shape: 'roundedRectangle', cornerRadius: 28 }), padding({ horizontal: 8, bottom: 8 })]}>
        <HStack alignment="center" spacing={8}>
          <VStack alignment="leading" spacing={2} modifiers={[padding({ leading: 4 })]}>
            <UIText modifiers={muted(12)}>{asking ? 'Asking about' : `${progress.marked} marked · ${progress.left} left`}</UIText>
            <UIText modifiers={[font({ size: 15, weight: 'semibold' }), lineLimit(3)]}>{asking ? item.title : group.title}</UIText>
          </VStack>
          <Spacer />
          <RoundIcon symbol="xmark" label="Dismiss the cards" onPress={() => open(undefined)} />
        </HStack>
        {asking ? null : (
          <HStack spacing={8}>
            <Wide narrow prominent id="decisions-resume" label="Resume"
              onPress={() => { composerRef?.current?.dismissKeyboard(); open({ ...view, mode: 'card' }); }} />
            <Wide narrow id="decisions-review" label="Review"
              onPress={() => { composerRef?.current?.dismissKeyboard(); open({ ...view, sheet: 'review' }); }} />
          </HStack>
        )}
      </VStack>
    );
  }

  const suggested = group.choices.find(choice => choice.id === item.suggested);
  const undone = undoDecision(saved.state, group.id);
  return (
    <VStack alignment="leading" spacing={10}
      modifiers={[padding({ all: 14 }), glassEffect({ glass: { variant: 'regular' }, shape: 'roundedRectangle', cornerRadius: 28 }),
        padding({ horizontal: 8, bottom: 8 })]}>
      <HStack spacing={8}>
        <UIText modifiers={muted()}>{`${group.title} · ${index + 1} of ${group.items.length}`}</UIText>
        <Spacer />
        <RoundIcon symbol="list.bullet" label="List all items" onPress={() => open({ ...view, sheet: 'list' })} />
        <RoundIcon symbol="xmark" label="Hide the cards" onPress={() => open({ ...view, mode: 'bar' })} />
      </HStack>
      <ScrollView key={item.id} modifiers={[frame({ height: Math.min(textHeight, textLimit) })]}>
        <VStack alignment="leading" spacing={10} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' }),
          onGeometryChange(({ height }) => {
            if (height > 0) setTextHeight(previous => Math.abs(previous - height) > 1 ? height : previous);
          })]}>
          <UIText modifiers={[font({ size: 19, weight: 'bold' }), whole()]}>{item.title}</UIText>
          {suggested || item.reason ? (
            <UIText modifiers={[font({ size: 15 }), whole()]}>
              {[suggested ? `Suggested: ${suggested.label.toLowerCase()}.` : '', item.reason ?? ''].filter(Boolean).join(' ')}
            </UIText>
          ) : null}
          {item.warning ? <Warning text={item.warning} scheme={scheme} /> : null}
        </VStack>
      </ScrollView>
      <HStack spacing={20}>
        {item.taskId || item.detail ? (
          <Button label="Read more" onPress={() => open({ ...view, sheet: 'detail' })}
            modifiers={[buttonStyle('borderless'), accessibilityIdentifier('decisions-read-more')]} />
        ) : null}
        <Button label="Ask about this" onPress={() => composerRef?.current?.focus()}
          modifiers={[buttonStyle('borderless'), accessibilityIdentifier('decisions-ask')]} />
        <Spacer />
        {undone.key ? (
          <Button label="Undo last" onPress={() => {
            useDecisionStore.getState().update(set.id, current => ({ ...current, state: undone.state }));
            open({ ...view, itemId: group.items.find(candidate => decisionKey(group.id, candidate.id) === undone.key)?.id });
          }} modifiers={[buttonStyle('borderless'), accessibilityIdentifier('decisions-undo')]} />
        ) : null}
      </HStack>
      <Choices group={group} item={item} onChoose={choose} prefix="decisions" />
      {marked ? <UIText modifiers={muted()}>{`Marked: ${marked}`}</UIText> : null}
    </VStack>
  );
}

function SheetHeader({ title, onClose }: { title: string; onClose: () => void }) {
  return (
    <HStack modifiers={[padding({ top: 18, horizontal: 18, bottom: 8 })]}>
      <UIText modifiers={[font({ size: 17, weight: 'semibold' }), lineLimit(1)]}>{title}</UIText>
      <Spacer />
      <RoundIcon symbol="xmark" label="Close" onPress={onClose} />
    </HStack>
  );
}

/** The full task, with the same choices floating over the text. */
function Detail({ scheme }: { scheme: 'dark' | 'light' }) {
  const { view, group, index, item, open } = useCurrent();
  const choose = useChoose();
  const task = useQuery({ queryKey: ['decision-task', item?.taskId], queryFn: () => tasksApi.get(item!.taskId!), enabled: !!item?.taskId });
  const comments = useQuery({ queryKey: ['decision-comments', item?.taskId], queryFn: () => commentsApi.list(item!.taskId!), enabled: !!item?.taskId });
  if (!view || !group || !item) return null;
  const close = () => open({ ...view, sheet: undefined });
  const failed = task.isError || comments.isError;
  return (
    <ZStack alignment="bottom">
      <VStack spacing={0}>
        <SheetHeader title={`${group.title} · ${index + 1} of ${group.items.length}`} onClose={close} />
        <ScrollView>
          <VStack alignment="leading" spacing={12} modifiers={[padding({ horizontal: 18, bottom: 120 }), frame({ maxWidth: Infinity, alignment: 'leading' })]}>
            <UIText modifiers={[font({ size: 22, weight: 'bold' })]}>{task.data?.title ?? item.title}</UIText>
            {task.data ? <UIText modifiers={muted()}>{`Status: ${task.data.status.replace('_', ' ')}`}</UIText> : null}
            {item.reason ? <UIText modifiers={[font({ size: 15 })]}>{item.reason}</UIText> : null}
            {item.warning ? <Warning text={item.warning} scheme={scheme} /> : null}
            {item.detail ? <UIText modifiers={[font({ size: 15 })]}>{item.detail}</UIText> : null}
            {item.taskId && task.isPending ? <ProgressView /> : null}
            {failed ? (
              <HStack spacing={10}>
                <UIText modifiers={muted(14)}>Couldn’t load the whole task.</UIText>
                <Button label="Try again" onPress={() => { void task.refetch(); void comments.refetch(); }} modifiers={[buttonStyle('borderless')]} />
              </HStack>
            ) : null}
            {task.data ? <>
              <UIText modifiers={muted()}>Description</UIText>
              <UIText modifiers={[font({ size: 15 })]}>{task.data.description?.trim() || 'No description.'}</UIText>
            </> : null}
            {comments.data ? <>
              <UIText modifiers={muted()}>{comments.data.length ? 'Comments' : 'No comments.'}</UIText>
              {comments.data.map(comment => <UIText key={comment.id} modifiers={[font({ size: 15 })]}>{comment.content}</UIText>)}
            </> : null}
            {task.data ? (
              <Button label="Open full task" modifiers={[buttonStyle('borderless')]} onPress={() => {
                const opened = task.data;
                close();
                // Wait for this sheet to leave before the task sheet is presented.
                setTimeout(() => useSheetStore.getState().openSheet(opened), 450);
              }} />
            ) : null}
          </VStack>
        </ScrollView>
      </VStack>
      <HStack modifiers={[padding({ horizontal: 16, bottom: 24 })]}>
        <Choices group={group} item={item} onChoose={choose} prefix="decisions-detail" />
      </HStack>
    </ZStack>
  );
}

/** Every item in the group. Nothing arrives marked and there is no way to mark them all at once. */
function ItemList({ scheme }: { scheme: 'dark' | 'light' }) {
  const { view, set, group, saved, open } = useCurrent();
  if (!view || !set || !group) return null;
  const progress = groupProgress(group, saved.state);
  const effect = group.choices.filter(choice => choice.effect !== 'none');
  const toggle = effect.length === 1 ? effect[0] : undefined;
  const mark = (item: DecisionItem, choiceId: string | undefined) => useDecisionStore.getState().update(set.id, current => {
    const key = decisionKey(group.id, item.id);
    if (choiceId) return { ...current, state: markDecision(current.state, key, choiceId) };
    const { [key]: _removed, ...marks } = current.state.marks;
    return { ...current, state: { ...current.state, marks, history: current.state.history.filter(entry => entry !== key) } };
  });
  return (
    <VStack spacing={0}>
      <SheetHeader title={group.title} onClose={() => open({ ...view, sheet: undefined })} />
      <UIText modifiers={[...muted(), padding({ horizontal: 18, bottom: 8 })]}>
        {`${progress.marked} of ${progress.total} marked · ${progress.left} left`}
      </UIText>
      <ScrollView>
        <VStack spacing={14} modifiers={[padding({ horizontal: 18, bottom: 40 })]}>
          {group.items.map(item => {
            const key = decisionKey(group.id, item.id);
            const current = saved.state.marks[key];
            const label = current === DECISION_SKIP ? 'Skipped' : group.choices.find(choice => choice.id === current)?.label;
            const applied = saved.state.applied.includes(key);
            return (
              <HStack key={item.id} alignment="center" spacing={10}>
                <Button onPress={() => open({ ...view, itemId: item.id, mode: 'card', sheet: undefined })} modifiers={[buttonStyle('plain')]}>
                  <VStack alignment="leading" spacing={2} modifiers={[frame({ maxWidth: Infinity, minHeight: 44, alignment: 'leading' }), contentShape(shapes.rectangle())]}>
                    <UIText modifiers={[font({ size: 15 }), lineLimit(2)]}>{item.title}</UIText>
                    {item.warning ? <Warning text={item.warning} scheme={scheme} lines={1} />
                      : item.reason ? <UIText modifiers={[...muted(12), lineLimit(1)]}>{item.reason}</UIText> : null}
                    {label || applied ? <UIText modifiers={muted(12)}>{applied ? 'Applied' : `Marked: ${label}`}</UIText> : null}
                  </VStack>
                </Button>
                {applied ? null : toggle ? (
                  <Button onPress={() => mark(item, current === toggle.id ? undefined : toggle.id)}
                    modifiers={[buttonStyle('plain'), accessibilityLabel(`${current === toggle.id ? 'Unmark' : toggle.label}: ${item.title}`)]}>
                    <HStack modifiers={[frame({ width: 44, height: 44 }), contentShape(shapes.rectangle())]}>
                      <Image systemName={current === toggle.id ? 'checkmark.circle.fill' : 'circle'} size={24} />
                    </HStack>
                  </Button>
                ) : (
                  <Menu label={<Image systemName="ellipsis.circle" size={24} />} modifiers={[frame({ width: 44, height: 44 }), accessibilityLabel(`Choose for ${item.title}`)]}>
                    {group.choices.map(choice => <Button key={choice.id} label={choice.label} onPress={() => mark(item, choice.id)} />)}
                    <Button label="Skip" onPress={() => mark(item, DECISION_SKIP)} />
                  </Menu>
                )}
              </HStack>
            );
          })}
        </VStack>
      </ScrollView>
      <HStack modifiers={[padding({ horizontal: 16, bottom: 20 })]}>
        <Wide id="decisions-list-done" label="Done" prominent onPress={() => open({ ...view, sheet: undefined })} />
      </HStack>
    </VStack>
  );
}

const taskApi: DecisionTaskApi = {
  get: id => tasksApi.get(id),
  complete: (id, state) => tasksApi.complete(id, state),
  setStatus: (id, status) => tasksApi.update(id, { status }),
  comments: id => commentsApi.list(id),
  // The reason comes from an agent, so a mention in it must not start more agent work.
  addComment: (id, content) => commentsApi.create(id, content, uuidv7(), undefined, false),
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'This change did not save.');
const without = <T,>(values: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(values).filter(([entry]) => entry !== key));

/** Counts, what was skipped, and the one button that changes anything. */
function Review({ composerRef }: { composerRef: React.RefObject<LucidComposerHandle | null> }) {
  const { view, set, group, saved, open } = useCurrent();
  const queryClient = useQueryClient();
  const busy = useDecisionStore(state => !!state.running[set?.id ?? '']);
  if (!view || !set || !group) return null;
  const progress = groupProgress(group, saved.state);
  const changes = pendingChanges(set, saved.state, group.id);
  const failed = group.items.filter(item => saved.failed[decisionKey(group.id, item.id)]);
  const skipped = group.items.find(item => saved.state.marks[decisionKey(group.id, item.id)] === DECISION_SKIP);
  const waiting = group.items.find(item => !(decisionKey(group.id, item.id) in saved.state.marks));
  const undoable = group.items.flatMap(item => {
    const key = decisionKey(group.id, item.id);
    return item.taskId && saved.lastApplied.includes(key) ? [{ key, taskId: item.taskId }] : [];
  });
  const run = (work: () => Promise<void>) => useDecisionStore.getState().run(set.id, async () => {
    try { await work(); } finally { void queryClient.invalidateQueries(); }
  });
  const update = useDecisionStore.getState().update;
  const fail = (key: string, error: unknown) => update(set.id, current => ({ ...current, failed: { ...current.failed, [key]: messageOf(error) } }));
  // Each result is saved as it happens, so leaving halfway forgets nothing.
  const apply = () => run(async () => {
    const completed: string[] = [];
    for (const change of changes) {
      try {
        const before = (await applyDecisionChange(change, taskApi))?.before;
        if (before) completed.push(change.key);
        update(set.id, current => ({ ...current,
          state: { ...current.state, applied: [...current.state.applied, change.key] },
          failed: without(current.failed, change.key),
          ...(before ? { lastApplied: [...completed], before: { ...current.before, [change.key]: before } } : {}) }));
      } catch (error) { fail(change.key, error); }
    }
  });
  const undo = () => run(async () => {
    for (const { key, taskId } of undoable) {
      try {
        await revertDecisionChange(taskId, saved.before[key], taskApi);
        update(set.id, current => ({ ...current,
          state: { ...current.state, applied: current.state.applied.filter(entry => entry !== key) },
          lastApplied: current.lastApplied.filter(entry => entry !== key),
          before: without(current.before, key), failed: without(current.failed, key) }));
      } catch (error) { fail(key, error); }
    }
  });
  const goTo = (item: DecisionItem) => open({ ...view, itemId: item.id, mode: 'card', sheet: undefined });
  const counts = [...group.choices.map(choice => `${progress.byChoice[choice.id] ?? 0} ${choice.label.toLowerCase()}`),
    `${progress.skipped} skipped`, `${progress.left} left`].join(' · ');
  return (
    <VStack spacing={0}>
      <SheetHeader title={group.title} onClose={() => open({ ...view, mode: 'bar', sheet: undefined })} />
      <ScrollView>
        <VStack alignment="leading" spacing={14} modifiers={[padding({ horizontal: 18, bottom: 20 }), frame({ maxWidth: Infinity, alignment: 'leading' })]}>
          <UIText modifiers={[font({ size: 17, weight: 'semibold' })]}>
            {progress.applied ? `${progress.applied} applied` : 'No task has changed yet'}
          </UIText>
          <UIText modifiers={muted(14)}>{counts}</UIText>
          {skipped ? <Button label="Go through the skipped ones" onPress={() => goTo(skipped)} modifiers={[buttonStyle('borderless')]} /> : null}
          {waiting ? <Button label="Go through the ones left" onPress={() => goTo(waiting)} modifiers={[buttonStyle('borderless')]} /> : null}
          {failed.map(item => (
            <VStack key={item.id} alignment="leading" spacing={2}>
              <UIText modifiers={[font({ size: 15 })]}>{item.title}</UIText>
              <UIText modifiers={muted()}>{saved.failed[decisionKey(group.id, item.id)]!}</UIText>
            </VStack>
          ))}
          {changes.map(change => (
            <VStack key={change.key} alignment="leading" spacing={2}>
              <UIText modifiers={[font({ size: 15 })]}>{`Complete: ${change.title}`}</UIText>
              {change.comment ? <UIText modifiers={muted()}>{`Comment: ${change.comment}`}</UIText> : null}
            </VStack>
          ))}
          {undoable.length ? <Button label={`Undo the last ${undoable.length}`} onPress={() => void undo()} modifiers={[buttonStyle('borderless'), disabled(busy)]} /> : null}
          <Button label="Add report to message" modifiers={[buttonStyle('borderless')]} onPress={() => {
            open({ ...view, mode: 'bar', sheet: undefined });
            composerRef.current?.setText(decisionReport(set, saved.state), { focus: true });
          }} />
        </VStack>
      </ScrollView>
      <HStack spacing={10} modifiers={[padding({ horizontal: 16, bottom: 20 })]}>
        {busy ? <ProgressView /> : null}
        <Wide id="decisions-apply" prominent off={busy || !changes.length}
          label={changes.length ? `Apply ${changes.length} ${changes.length === 1 ? 'change' : 'changes'}` : 'Nothing to apply'}
          onPress={() => void apply()} />
      </HStack>
    </VStack>
  );
}

export function DecisionSheets({ scheme, composerRef }: { scheme: 'dark' | 'light'; composerRef: React.RefObject<LucidComposerHandle | null> }) {
  const { view, item, open } = useCurrent();
  const sheet = item ? view?.sheet : undefined;
  return (
    <BottomSheet isPresented={!!sheet} onIsPresentedChange={(shown) => { if (!shown && view?.sheet) open({ ...view, sheet: undefined }); }}>
      <Group modifiers={[presentationDetents(['large']), presentationDragIndicator('visible')]}>
        {sheet === 'detail' ? <Detail scheme={scheme} /> : sheet === 'list' ? <ItemList scheme={scheme} /> : sheet === 'review' ? <Review composerRef={composerRef} /> : <Spacer />}
      </Group>
    </BottomSheet>
  );
}
