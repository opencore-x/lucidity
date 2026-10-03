import * as React from 'react';
import { View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { CARD_CATALOG, CardIdSchema, type CardId, type StyledCardId } from '@lucidity/shared';
import { useCardStudio, useStudioMutation, useWeeklyReview } from '@/hooks/useCardStudio';
import { useGitHubContributions } from '@/hooks/useGitHubContributions';
import { useAttentionStore } from '@/stores/attentionStore';
import { useGoals } from '@/hooks/useGoals';
import { useQueryClient } from '@tanstack/react-query';
import {
  StudioButton,
  StudioText,
  StudioScreen,
  StudioPanel,
  ui,
} from '@/components/card-studio/controls';

function Timestamp({ at }: { at?: string | number | null }) {
  return (
    <StudioText muted>
      {at ? new Date(at).toLocaleString() : 'No successful refresh yet'}
    </StudioText>
  );
}
function GitHubRefresh() {
  const github = useGitHubContributions();
  return <Timestamp at={github.data?.snapshot?.fetchedAt} />;
}
function GoalsInfo() {
  const goals = useGoals();
  const router = useRouter();
  return (
    <StudioPanel>
      <StudioText bold>Quietly, over time</StudioText>
      <StudioText muted>
        Lucid checks linked work once a day on your connected computer. Weekly, monthly and yearly
        reviews cover completed calendar periods in the goal’s timezone.
      </StudioText>
      <StudioText muted>
        The timeline shows time remaining. There is no estimated completion percentage. A missed
        check, missing source or quiet week is never proof you did nothing.
      </StudioText>
      <StudioText muted>
        Flip to edit and save explicitly. Removing a link tells Lucid not to add it again. Proposed
        work needs your approval, and you can stop a draft before it finishes.
      </StudioText>
      <StudioButton label="Create a goal" onPress={() => router.replace('/goal')} />
      {goals.data?.goals.map(({ goal }) => (
        <StudioButton
          key={goal.id}
          label={`${goal.title} · ${goal.status}`}
          secondary
          onPress={() => router.replace({ pathname: '/goal', params: { id: goal.id } })}
        />
      ))}
    </StudioPanel>
  );
}
function GoalsRefresh() {
  const goals = useGoals();
  return <Timestamp at={goals.data?.refreshedAt} />;
}
function WeeklyRefresh() {
  const weekly = useWeeklyReview();
  return <Timestamp at={weekly.data?.refreshedAt} />;
}
function RefreshDetails({ id }: { id: CardId }) {
  const studio = useCardStudio();
  const writtenAt = useAttentionStore((state) => state.writtenAt);
  const client = useQueryClient();
  if (id === 'github') return <GitHubRefresh />;
  if (id === 'goals') return <GoalsRefresh />;
  if (id === 'weekly-review') return <WeeklyRefresh />;
  if (id === 'attention') return <Timestamp at={writtenAt} />;
  if (id === 'today') {
    const latest = client
      .getQueryCache()
      .findAll({
        queryKey: ['tasks'],
        predicate: (query) => {
          const filter = query.queryKey[1] as {
            rootOnly?: boolean;
            open?: boolean;
            dueBefore?: string;
          };
          return !!(filter?.rootOnly && filter.open && filter.dueBefore);
        },
      })
      .reduce((at, query) => Math.max(at, query.state.dataUpdatedAt), 0);
    return <Timestamp at={latest || null} />;
  }
  return <Timestamp at={studio.data?.refreshedAt} />;
}
export default function CardInfoScreen() {
  const params = useLocalSearchParams<{ id: string; updateKey?: string }>();
  const parsed = CardIdSchema.safeParse(params.id);
  const id = parsed.success ? parsed.data : 'attention';
  const card = CARD_CATALOG.find((item) => item.id === id)!;
  const studio = useCardStudio();
  const write = useStudioMutation();
  const router = useRouter();
  const [removedAt, setRemovedAt] = React.useState<number | null>(null);
  const added = studio.data?.preferences.order.includes(id);
  const variant = card.styles ? studio.data?.preferences.styles[id as StyledCardId] : undefined;
  const disabled = write.pending || !studio.data;
  const remove = async () => {
    const index = studio.data?.preferences.order.indexOf(id) ?? 0;
    try {
      await write.preference({ type: 'remove', id });
      setRemovedAt(index);
    } catch {
      /* Mutation presents errors. */
    }
  };
  return (
    <StudioScreen title="About this card">
      <StudioText size={30} bold>
        {card.name}
      </StudioText>
      <StudioText muted>{card.description}</StudioText>
      {id === 'goals' && <GoalsInfo />}
      <StudioButton label="Explore Card Studio" onPress={() => router.replace('/card-studio')} />
      {!studio.data && (
        <StudioPanel>
          <StudioText muted>
            {studio.isError
              ? 'Your card settings couldn’t load. You can still explore Card Studio.'
              : 'Loading your card settings…'}
          </StudioText>
          {studio.isError && (
            <StudioButton
              label="Try again"
              secondary
              busy={studio.isFetching}
              onPress={() => {
                void studio.refetch();
              }}
            />
          )}
        </StudioPanel>
      )}
      <StudioPanel>
        <StudioText bold>Made by</StudioText>
        <StudioText muted>{id === 'attention' ? 'Lucid' : 'Lucidity'}</StudioText>
        <StudioText bold>Data source</StudioText>
        <StudioText muted>{card.source}</StudioText>
        <StudioText bold>Last successful refresh</StudioText>
        <RefreshDetails id={id} />
        {id === 'attention' && (
          <StudioText size={13} muted>
            The generating model isn’t recorded for this update.
          </StudioText>
        )}
        {id === 'github' && (
          <StudioText size={13} muted>
            Contributions refresh up to twice a day. Saved data stays visible during updates.
          </StudioText>
        )}
      </StudioPanel>
      {card.styles && (
        <StudioPanel>
          <StudioText bold>Card style</StudioText>
          <View style={ui.row}>
            {(['glance', 'act'] as const).map((style) => (
              <StudioButton
                key={style}
                label={style === 'glance' ? 'Glance' : 'Act'}
                secondary={style !== variant}
                disabled={disabled}
                onPress={() => {
                  void write
                    .preference({
                      type: 'style',
                      id: id as StyledCardId,
                      style,
                    })
                    .catch(() => {});
                }}
                style={{ flex: 1 }}
              />
            ))}
          </View>
        </StudioPanel>
      )}
      {id === 'attention' && params.updateKey && (
        <StudioButton
          label="Dismiss this update"
          secondary
          disabled={disabled}
          onPress={() => {
            void write
              .preference({ type: 'dismiss', key: params.updateKey! })
              .then(() => router.back())
              .catch(() => {});
          }}
        />
      )}
      {added ? (
        <StudioButton
          label={
            id === 'attention'
              ? 'Remove this card type'
              : id === 'habit-contributions'
                ? 'Remove habit contribution cards'
                : 'Remove from deck'
          }
          secondary
          disabled={disabled}
          onPress={() => {
            void remove();
          }}
        />
      ) : (
        <StudioButton
          label={removedAt !== null ? 'Undo removal' : 'Add to deck'}
          disabled={disabled}
          onPress={() => {
            void write
              .preference({ type: 'add', id, ...(removedAt !== null ? { index: removedAt } : {}) })
              .then(() => setRemovedAt(null))
              .catch(() => {});
          }}
        />
      )}
      <StudioText size={13} muted>
        Removing a card keeps its data, history, and connected accounts. Add it back any time in
        Card Studio.
      </StudioText>
      {id === 'habit-contributions' && (
        <StudioPanel>
          <StudioText bold>A little, often</StudioText>
          <StudioText muted>
            Each square is one day. Filled means logged; pale days are before the habit began or
            still in the future. A missed check-in is simply not logged.
          </StudioText>
          <StudioText muted>
            The graph shows 13 calendar weeks. Total repetitions, completion rate and longest daily
            streak cover the habit’s full history, through today in your time zone. Earlier
            check-ins recorded in Daily rhythm are included.
          </StudioText>
          <StudioText muted>
            Flip a card to rename it, change its goal or choose a colour. Save changes applies your
            edits. Logging and undoing today updates Daily rhythm too.
          </StudioText>
        </StudioPanel>
      )}
      {(id === 'habits' || id === 'habit-contributions') && (
        <StudioButton label="Manage habits" secondary onPress={() => router.replace('/habits')} />
      )}
      {id === 'focus' && (
        <StudioButton
          label="Sessions and history"
          secondary
          onPress={() => router.replace('/focus')}
        />
      )}
    </StudioScreen>
  );
}
