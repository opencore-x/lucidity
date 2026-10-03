import * as React from 'react';
import { Alert, View, TextInput, Keyboard } from 'react-native';
import { useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@clerk/clerk-expo';
import { uuidv7 } from 'uuidv7';
import {
  GoalInputSchema,
  goalNoteId,
  withGoalNoteId,
  goalReferenceKey,
  type GoalInput,
  type GoalReference,
  type GoalDetail,
  type GoalAction,
} from '@lucidity/shared';
import { useGoals, useGoalContext, useGoalWrite } from '@/hooks/useGoals';
import { useNotes } from '@/hooks/useNotes';
import { useLucid } from '@/hooks/useLucidAsk';
import { useCardStudio, useStudioMutation } from '@/hooks/useCardStudio';
import {
  StudioScreen,
  StudioPanel,
  StudioText,
  StudioButton,
} from '@/components/card-studio/controls';
import { useCardColors } from '@/components/native/deck/useCardColors';
import { notesBackend } from '@/lib/notes';
import { tasksApi } from '@/api/tasks';
import { useSheetStore } from '@/stores/sheetStore';
import { FONTS } from '@/lib/fonts';
import { monthTimeframe, goalDurationLabel } from '@/lib/goals';
import { GoalEditor } from './goal-editor';

async function findNote(id: string) {
  const notes = await notesBackend.list({ limit: 2000 });
  const matches: Awaited<ReturnType<typeof notesBackend.read>>[] = [];
  for (const item of notes) {
    try {
      const note = await notesBackend.read(item.path);
      if (goalNoteId(note.content) === id) matches.push(note);
    } catch {
      /* A missing iCloud file must not resolve to another note. */
    }
  }
  if (matches.length !== 1)
    throw new Error(
      'This note is not available in the current vault. Check that iCloud has downloaded it.'
    );
  return matches[0]!;
}
const failure = (error: unknown) =>
  Alert.alert('Couldn’t finish', error instanceof Error ? error.message : 'Please try again.');

function CreateGoal() {
  const router = useRouter();
  const write = useGoalWrite();
  const studio = useCardStudio();
  const preferences = useStudioMutation();
  const [id] = React.useState(uuidv7);
  const [revision, setRevision] = React.useState(0);
  const [draft, setDraft] = React.useState<GoalInput>(() => {
    const now = new Date();
    return {
      title: '',
      timeframe: monthTimeframe(
        now.getFullYear(),
        now.getMonth(),
        Intl.DateTimeFormat().resolvedOptions().timeZone
      ),
      status: 'active',
      tracking: true,
      reviews: ['weekly', 'monthly'],
    };
  });
  const [error, setError] = React.useState<string>();
  const save = async () => {
    Keyboard.dismiss();
    setError(undefined);
    try {
      const saved = await write.mutateAsync({
        path: `/${id}`,
        method: 'PUT',
        body: { ...draft, id, revision },
      });
      setRevision(saved.goal.revision);
      if (!studio.data?.preferences.order.includes('goals'))
        await preferences.preference({ type: 'add', id: 'goals' });
      router.replace({ pathname: '/goal', params: { id: saved.goal.id, section: 'links' } });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reconnect to save. Your draft is still here.');
    }
  };
  return (
    <StudioScreen title="New goal">
      <StudioText size={32} bold>
        What do you want to achieve?
      </StudioText>
      <StudioPanel>
        <GoalEditor draft={draft} onChange={setDraft} disabled={write.isPending} />
      </StudioPanel>
      <StudioText muted>
        Lucid looks for connections in your tasks, projects, notes and habits. Routine checks stay
        quiet. Any proposed work needs your approval.
      </StudioText>
      <StudioText size={13} muted>
        Checks run on your connected computer. A missed check never means you did nothing.
      </StudioText>
      {error && <StudioText muted>{error}</StudioText>}
      <StudioButton
        label="Create goal"
        busy={write.isPending || preferences.pending}
        disabled={!GoalInputSchema.safeParse(draft).success}
        onPress={() => void save()}
      />
    </StudioScreen>
  );
}

function SourceButton({
  reference,
  title,
  available = true,
}: {
  reference: GoalReference;
  title: string | null;
  available?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const open = async () => {
    setBusy(true);
    try {
      if (reference.kind === 'task')
        useSheetStore.getState().openSheet(await tasksApi.get(reference.id));
      if (reference.kind === 'project')
        router.push({ pathname: '/project/[id]', params: { id: reference.id } });
      if (reference.kind === 'habit') router.push('/habits');
      if (reference.kind === 'note') {
        const note = await findNote(reference.id);
        router.push({ pathname: '/note/[id]', params: { id: note.path } } as Href);
      }
    } catch (error) {
      failure(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <StudioButton
      label={
        available
          ? (title ?? (reference.kind === 'note' ? 'Open private note' : 'Open source'))
          : 'Source unavailable'
      }
      secondary
      busy={busy}
      disabled={!available}
      onPress={() => void open()}
      style={{ justifyContent: 'flex-start', paddingHorizontal: 0 }}
    />
  );
}

function Links({ detail }: { detail: GoalDetail }) {
  const context = useGoalContext(detail.goal.id);
  const write = useGoalWrite();
  const notes = useNotes();
  const colors = useCardColors();
  const { userId } = useAuth();
  const [query, setQuery] = React.useState('');
  const [kind, setKind] = React.useState<GoalReference['kind']>('task');
  const noteNames = useQuery({
    queryKey: ['notes', 'goal-links', userId, detail.goal.id, detail.goal.revision],
    queryFn: async () =>
      Object.fromEntries(
        await Promise.all(
          detail.links
            .filter((link) => link.kind === 'note' && link.state === 'active')
            .map(async (link) => {
              try {
                return [link.id, (await findNote(link.id)).title];
              } catch {
                return [link.id, null];
              }
            })
        )
      ),
    enabled: !!userId,
  });
  const link = async (reference: GoalReference, state: 'active' | 'rejected' = 'active') => {
    await write.mutateAsync({
      path: `/${detail.goal.id}/links`,
      method: 'PUT',
      body: {
        ...reference,
        revision: detail.goal.revision,
        source: 'manual',
        reason: 'Connected by you.',
        state,
      },
    });
  };
  const addNote = async (path: string) => {
    const note = await notesBackend.read(path);
    const id = goalNoteId(note.content) ?? uuidv7();
    const content = withGoalNoteId(note.content, id);
    if (content !== note.content)
      await notesBackend.write(path, content, 'overwrite', note.revision);
    await link({ kind: 'note', id });
  };
  const candidates =
    context.data?.candidates.filter(
      (item) =>
        item.kind === kind &&
        item.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()) &&
        !detail.links.some(
          (link) => link.state === 'active' && goalReferenceKey(link) === goalReferenceKey(item)
        )
    ) ?? [];
  return (
    <>
      <StudioText muted>
        Lucid can find connections automatically. Remove any that don’t belong; Lucid will remember
        your correction.
      </StudioText>
      {detail.links
        .filter((link) => link.state === 'active')
        .map((item) => (
          <StudioPanel key={goalReferenceKey(item)}>
            <SourceButton
              reference={item}
              title={item.kind === 'note' ? (noteNames.data?.[item.id] ?? null) : item.title}
              available={item.available}
            />
            <StudioText muted size={13}>
              {item.source === 'ai' ? 'Found by Lucid' : 'Linked by you'} · {item.reason}
            </StudioText>
            <StudioButton
              label="Remove link"
              secondary
              disabled={write.isPending}
              onPress={() => void link(item, 'rejected').catch(failure)}
            />
          </StudioPanel>
        ))}
      <StudioText size={22} bold>
        Add context
      </StudioText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {(['task', 'project', 'note', 'habit'] as const).map((value) => (
          <StudioButton
            key={value}
            label={value[0].toUpperCase() + value.slice(1)}
            secondary={kind !== value}
            onPress={() => setKind(value)}
            style={{ paddingHorizontal: 12 }}
          />
        ))}
      </View>
      <TextInput
        accessibilityLabel="Find goal context"
        placeholder="Find something related…"
        placeholderTextColor={colors.muted}
        value={query}
        onChangeText={setQuery}
        style={{
          padding: 14,
          minHeight: 48,
          borderRadius: 12,
          backgroundColor: colors.background,
          color: colors.foreground,
          fontFamily: FONTS.regular,
        }}
      />
      {kind === 'note' ? (
        <>
          <StudioText size={13} muted>
            Notes stay in your private vault. Linking adds an ID to the note so the connection can
            survive renaming.
          </StudioText>
          {notes.isError && (
            <StudioButton label="Retry notes" secondary onPress={() => void notes.refetch()} />
          )}
          {(notes.data ?? [])
            .filter((note) => note.title.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
            .slice(0, 30)
            .map((note) => (
              <StudioButton
                key={note.path}
                label={`Link ${note.title}`}
                secondary
                disabled={write.isPending}
                onPress={() => void addNote(note.path).catch(failure)}
              />
            ))}
        </>
      ) : (
        <>
          {context.isPending ? (
            <StudioText muted>Loading available context…</StudioText>
          ) : context.isError ? (
            <StudioButton label="Retry context" onPress={() => void context.refetch()} />
          ) : !candidates.length ? (
            <StudioText muted>No matching sources in the available context.</StudioText>
          ) : (
            candidates
              .slice(0, 40)
              .map((item) => (
                <StudioButton
                  key={goalReferenceKey(item)}
                  label={`Link ${item.title}`}
                  secondary
                  disabled={write.isPending}
                  onPress={() => void link(item).catch(failure)}
                />
              ))
          )}
        </>
      )}
    </>
  );
}

function Action({ detail, action }: { detail: GoalDetail; action: GoalAction }) {
  const write = useGoalWrite();
  const [savedNote, setSavedNote] = React.useState<string>();
  const router = useRouter();
  const decide = (decision: 'approve' | 'cancel') =>
    write
      .mutateAsync({
        path: `/${detail.goal.id}/actions/${action.id}/decision`,
        body: { decision, expectedUpdatedAt: action.updatedAt },
      })
      .catch(failure);
  const saveToNotes = async () => {
    const path = `Goals/Draft-${action.id}.md`;
    const content = withGoalNoteId(action.resultMarkdown!, action.id);
    try {
      await notesBackend.write(path, content, 'create');
    } catch (error) {
      if ((await notesBackend.read(path)).content !== content) throw error;
    }
    setSavedNote(path);
  };
  return (
    <StudioPanel>
      <StudioText size={12} muted bold>
        {action.status === 'completed' ? 'DRAFT READY' : 'HELP WITH PERMISSION'}
      </StudioText>
      <StudioText size={28} bold>
        {action.title}
      </StudioText>
      <StudioText>{action.instruction}</StudioText>
      <StudioText size={12} muted bold>
        INPUTS
      </StudioText>
      {action.references.map((ref) => {
        const link = detail.links.find((item) => goalReferenceKey(item) === goalReferenceKey(ref));
        return (
          <SourceButton
            key={goalReferenceKey(ref)}
            reference={ref}
            title={link?.title ?? null}
            available={link?.available ?? true}
          />
        );
      })}
      {action.status === 'proposed' || action.status === 'failed' ? (
        <>
          <StudioText muted>
            Lucid will read these sources and write a draft for your review. Nothing will be sent or
            published. This approval covers only the draft above.
          </StudioText>
          {action.error && <StudioText muted>{action.error}</StudioText>}
          <StudioButton
            label={action.status === 'failed' ? 'Approve retry' : 'Approve draft'}
            busy={write.isPending}
            onPress={() => void decide('approve')}
          />
          <StudioButton
            label="Not now"
            secondary
            disabled={write.isPending}
            onPress={() => void decide('cancel')}
          />
        </>
      ) : action.status === 'approved' || action.status === 'running' ? (
        <>
          <StudioText muted>
            {action.status === 'approved'
              ? 'Approved. Lucid will pick this up on the next Goals run when your computer and linked sources are available.'
              : 'Lucid is preparing your draft. You can stop it here.'}
          </StudioText>
          <StudioButton
            label="Stop this draft"
            secondary
            disabled={write.isPending}
            onPress={() => void decide('cancel')}
          />
        </>
      ) : action.status === 'completed' ? (
        <>
          <StudioText size={13} muted>
            Saved for review. Nothing was published.
          </StudioText>
          {action.resultMarkdown && <StudioText>{action.resultMarkdown}</StudioText>}
          {action.resultNoteId ? (
            <SourceButton
              reference={{ kind: 'note', id: action.resultNoteId }}
              title="Open draft note"
            />
          ) : (
            action.resultMarkdown && (
              <StudioButton
                label={savedNote ? 'Open draft note' : 'Save to notes'}
                onPress={() =>
                  savedNote
                    ? router.push({ pathname: '/note/[id]', params: { id: savedNote } } as Href)
                    : void saveToNotes().catch(failure)
                }
              />
            )
          )}
        </>
      ) : (
        <StudioText muted>
          Declined or stopped. No further work will run for this proposal.
        </StudioText>
      )}
    </StudioPanel>
  );
}

function ExistingGoalScreen({ id, initialSection }: { id: string; initialSection?: string }) {
  const query = useGoals();
  const write = useGoalWrite();
  const router = useRouter();
  const lucid = useLucid();
  const [section, setSection] = React.useState(initialSection ?? 'progress');
  const detail = query.data?.goals.find((item) => item.goal.id === id);
  if (!detail)
    return (
      <StudioScreen title="Goal">
        <StudioText>
          {query.isPending
            ? 'Loading your goal…'
            : query.isError
              ? 'Your goal could not load.'
              : 'This goal is no longer available.'}
        </StudioText>
        <StudioButton label="Try again" onPress={() => void query.refetch()} />
      </StudioScreen>
    );
  const changeStatus = (status: GoalInput['status']) =>
    write
      .mutateAsync({ path: `/${id}`, method: 'PUT', body: { ...detail.goal, status } })
      .catch(failure);
  return (
    <StudioScreen title="Goal">
      <StudioText size={30} bold>
        {detail.goal.title}
      </StudioText>
      <StudioText muted>{goalDurationLabel(detail.goal)}</StudioText>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {(['progress', 'links', 'action'] as const).map((value) => (
          <StudioButton
            key={value}
            label={
              value === 'action' ? 'Help & drafts' : value === 'links' ? 'Context' : 'Progress'
            }
            secondary={section !== value}
            onPress={() => setSection(value)}
            style={{ paddingHorizontal: 12 }}
          />
        ))}
      </View>
      {query.isError && (
        <StudioText muted>Showing the last loaded check. Reconnect to refresh.</StudioText>
      )}
      {section === 'links' ? (
        <Links detail={detail} />
      ) : section === 'action' ? (
        <>
          {!detail.actions.length && (
            <StudioText muted>
              When Lucid finds a useful way to help, the proposal will appear here for you to
              review.
            </StudioText>
          )}
          {detail.actions.map((action) => (
            <Action key={action.id} action={action} detail={detail} />
          ))}
        </>
      ) : (
        <>
          {!detail.checks.length && (
            <StudioPanel>
              <StudioText bold>Your first check is ahead.</StudioText>
              <StudioText muted>
                Lucid checks active goals quietly on your connected computer. You can link context
                now. Missing evidence never means you did nothing.
              </StudioText>
            </StudioPanel>
          )}
          {detail.checks.map((check) => (
            <StudioPanel key={check.key}>
              <StudioText size={12} muted bold>
                {check.cadence.toUpperCase()} {check.cadence === 'daily' ? 'CHECK' : 'REVIEW'} ·{' '}
                {check.start} to {check.end}
              </StudioText>
              <StudioText size={21} bold>
                {check.summary}
              </StudioText>
              <StudioText size={12} muted>
                Checked {new Date(check.checkedAt).toLocaleString()} · Goal target at the time:{' '}
                {check.timeframe.end}
              </StudioText>
              {check.evidence.slice(0, 30).map((item) => (
                <View key={item.key} style={{ gap: 2 }}>
                  <StudioText size={12} muted>
                    {item.kind.replaceAll('_', ' ')} · {new Date(item.at).toLocaleDateString()}
                  </StudioText>
                  <SourceButton
                    reference={item.reference}
                    title={item.title}
                    available={item.available}
                  />
                </View>
              ))}
              {check.evidence.length > 30 && (
                <StudioText muted>
                  {check.evidence.length - 30} more changes recorded in this period.
                </StudioText>
              )}
              <StudioButton
                label="Discuss with Lucid"
                secondary
                onPress={() => {
                  lucid.ask(
                    `Let’s discuss my goal “${detail.goal.title}” for ${check.start} to ${check.end}. What moved it forward, and what should I focus on next?`,
                    {
                      context: JSON.stringify({
                        goal: detail.goal,
                        review: check,
                        links: detail.links,
                        instruction:
                          'Discuss this evidence. This is not approval to execute a proposal.',
                      }),
                    }
                  );
                  router.push('/ask-lucid');
                }}
              />
            </StudioPanel>
          ))}
        </>
      )}
      <View style={{ gap: 8 }}>
        <StudioButton
          label={detail.goal.status === 'active' ? 'Pause goal' : 'Resume goal'}
          secondary
          disabled={write.isPending}
          onPress={() => void changeStatus(detail.goal.status === 'active' ? 'paused' : 'active')}
        />
        {detail.goal.status !== 'completed' && (
          <StudioButton
            label="Mark goal complete"
            secondary
            disabled={write.isPending}
            onPress={() => void changeStatus('completed')}
          />
        )}
        {detail.goal.status !== 'archived' && (
          <StudioButton
            label="Archive goal"
            secondary
            disabled={write.isPending}
            onPress={() => void changeStatus('archived')}
          />
        )}
        <StudioButton label="Create another goal" secondary onPress={() => router.push('/goal')} />
      </View>
    </StudioScreen>
  );
}
export function GoalScreen() {
  const params = useLocalSearchParams<{ id?: string; section?: string }>();
  return params.id ? (
    <ExistingGoalScreen key={params.id} id={params.id} initialSection={params.section} />
  ) : (
    <CreateGoal />
  );
}
