import { useDeckCardLayout } from '@/components/native/deck/DeckCardLayout';
import * as React from 'react';
import { View, Text, ScrollView, StyleSheet, Keyboard } from 'react-native';
import { FlipHorizontal2, Info } from 'lucide-react-native';
import { useRouter } from 'expo-router';
import {
  GoalInputSchema,
  studioLocalDate,
  type GoalDetail,
  type GoalInput,
  type CardStyle,
} from '@lucidity/shared';
import { useGoals, useGoalWrite } from '@/hooks/useGoals';
import { FONTS } from '@/lib/fonts';
import { useCardColors } from '@/components/native/deck/useCardColors';
import { StudioButton, StudioText } from '@/components/card-studio/controls';
import { FlippableCard, useCardFlip } from '@/components/card-studio/flippable-card';
import { goalTimeLabel, goalDurationLabel, goalCardObservation } from '@/lib/goals';
import { GoalEditor } from './goal-editor';

function Timeline({ detail, now }: { detail: GoalDetail; now: Date }) {
  const colors = useCardColors();
  const { start, end, timeZone } = detail.goal.timeframe;
  const today = studioLocalDate(now, timeZone);
  const total = Math.max(1, Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000));
  const elapsed = Math.round((Date.parse(today) - Date.parse(start)) / 86_400_000);
  const ticks = Math.min(total + 1, 31);
  const active = elapsed < 0 || elapsed > total ? -1 : Math.round((elapsed / total) * (ticks - 1));
  const label = (date: string) =>
    new Date(date + 'T12:00:00Z')
      .toLocaleDateString('en', { day: 'numeric', month: 'short', timeZone: 'UTC' })
      .toUpperCase();
  return (
    <View
      accessible
      accessibilityLabel={`Timeframe ${start} to ${end}. Today ${today}. This shows time, not completion.`}
      style={{ gap: 7 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, height: 18 }}>
        {Array.from({ length: ticks }, (_, i) => (
          <View
            key={i}
            style={{
              flex: 1,
              height: i === active ? 18 : 10,
              borderRadius: 2,
              backgroundColor: i === active ? colors.foreground : colors.track,
            }}
          />
        ))}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        {[label(start), label(today), label(end)].map((value, index) => (
          <StudioText maxFontSizeMultiplier={1.6} key={index} size={10} muted>
            {value}
          </StudioText>
        ))}
      </View>
    </View>
  );
}

export function GoalCardFace({
  detail,
  variant,
  draft,
  onDraft,
  onSave,
  busy,
  error,
  onFlip,
  flipDisabled,
  preview = false,
  now = new Date(),
  onOpen,
}: {
  detail: GoalDetail;
  variant: CardStyle;
  draft: GoalInput;
  onDraft: (value: GoalInput) => void;
  onSave: () => Promise<void>;
  busy?: boolean;
  error?: string;
  onFlip?: () => void;
  flipDisabled?: boolean;
  preview?: boolean;
  now?: Date;
  onOpen: (section: 'progress' | 'links' | 'action') => void;
}) {
  const colors = useCardColors();
  const tile = useDeckCardLayout();
  const router = useRouter();
  const editing = variant === 'act';
  const observation = goalCardObservation(detail, now);
  const proposed = detail.actions.find(
    (action) => action.status === 'proposed' || action.status === 'failed'
  );
  const today = studioLocalDate(now, detail.goal.timeframe.timeZone);
  const checked = observation.check
    ? studioLocalDate(new Date(observation.check.checkedAt), detail.goal.timeframe.timeZone)
    : null;
  const checkLabel =
    checked === today
      ? 'Checked today'
      : checked
        ? `Checked ${new Date(observation.check!.checkedAt).toLocaleDateString('en', { day: 'numeric', month: 'short', timeZone: detail.goal.timeframe.timeZone })}`
        : 'Not checked yet';
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.background },
        tile && { padding: 16, gap: 12 },
      ]}
      testID={`goal-card-${variant}`}>
      <StudioText maxFontSizeMultiplier={1.6} size={12} bold muted>
        {editing ? 'YOUR GOAL' : `GOAL   /   ${goalTimeLabel(detail.goal.timeframe).toUpperCase()}`}
      </StudioText>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 12 }}
        contentInsetAdjustmentBehavior="never"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}>
        {editing ? (
          <>
            <GoalEditor compact draft={draft} onChange={onDraft} disabled={busy} />
            <StudioButton
              maxFontSizeMultiplier={1.6}
              label={`Connected context · ${detail.links.filter((link) => link.state === 'active').length}`}
              secondary
              onPress={() => onOpen('links')}
            />
          </>
        ) : (
          <>
            <Text
              maxFontSizeMultiplier={1.6}
              style={[
                styles.title,
                { color: colors.foreground },
                tile && { fontSize: 26, lineHeight: 30 },
              ]}>
              {detail.goal.title}
            </Text>
            <StudioText
              maxFontSizeMultiplier={1.6}
              size={14}
              muted
              style={{ fontFamily: FONTS.medium }}>
              {goalDurationLabel(detail.goal, now)}
            </StudioText>
            <Timeline detail={detail} now={now} />
            <View style={{ gap: 6 }}>
              <StudioText
                maxFontSizeMultiplier={1.6}
                size={14}
                bold
                style={{ color: observation.moving ? colors.success : colors.muted }}>
                {observation.label}
              </StudioText>
              <StudioText
                maxFontSizeMultiplier={1.6}
                size={20}
                style={{ fontFamily: FONTS.medium, lineHeight: 26 }}>
                {observation.summary}
              </StudioText>
            </View>
            <StudioText maxFontSizeMultiplier={1.6} size={12} muted>
              {observation.check
                ? `${observation.check.evidence.length} ${observation.check.evidence.length === 1 ? 'change' : 'changes'} in this check · `
                : ''}
              {checkLabel}
            </StudioText>
          </>
        )}
        {preview && (
          <StudioText maxFontSizeMultiplier={1.6} size={11} muted>
            Preview · example data
          </StudioText>
        )}
        {error && (
          <StudioText maxFontSizeMultiplier={1.6} size={12} muted>
            {error}
          </StudioText>
        )}
      </ScrollView>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <StudioButton
          maxFontSizeMultiplier={1.6}
          label={editing ? 'Save changes' : proposed ? 'Review action' : 'See progress'}
          busy={busy}
          disabled={editing && !GoalInputSchema.safeParse(draft).success}
          style={{ flex: 1, minHeight: 48 }}
          onPress={() => {
            if (editing) {
              Keyboard.dismiss();
              void onSave()
                .then(onFlip)
                .catch(() => {});
            } else onOpen(proposed ? 'action' : 'progress');
          }}
        />
        <StudioButton
          maxFontSizeMultiplier={1.6}
          secondary
          accessibilityLabel={editing ? 'Flip to goal progress' : 'Flip to edit goal'}
          disabled={flipDisabled}
          onPress={() => {
            Keyboard.dismiss();
            onFlip?.();
          }}
          style={styles.icon}>
          <FlipHorizontal2 size={20} color={colors.foreground} />
        </StudioButton>
        <StudioButton
          maxFontSizeMultiplier={1.6}
          secondary
          accessibilityLabel="About goals"
          onPress={() => router.push({ pathname: '/card-info', params: { id: 'goals' } })}
          style={styles.icon}>
          <Info size={20} color={colors.muted} />
        </StudioButton>
      </View>
    </View>
  );
}
function LiveFace(
  props: Omit<React.ComponentProps<typeof GoalCardFace>, 'onFlip' | 'flipDisabled'>
) {
  const flip = useCardFlip();
  return <GoalCardFace {...props} onFlip={flip?.flip} flipDisabled={flip?.disabled} />;
}
function ExistingGoal({ detail, offline }: { detail: GoalDetail; offline: boolean }) {
  const router = useRouter();
  const write = useGoalWrite();
  const latest = GoalInputSchema.parse(detail.goal);
  const [base, setBase] = React.useState({ input: latest, revision: detail.goal.revision });
  const [draft, setDraft] = React.useState(latest);
  const dirty = JSON.stringify(draft) !== JSON.stringify(base.input);
  if (!dirty && base.revision !== detail.goal.revision) {
    setBase({ input: latest, revision: detail.goal.revision });
    setDraft(latest);
  }
  const save = async () => {
    const saved = await write.mutateAsync({
      path: `/${detail.goal.id}`,
      method: 'PUT',
      body: { ...draft, id: detail.goal.id, revision: base.revision },
    });
    setBase({ input: GoalInputSchema.parse(saved.goal), revision: saved.goal.revision });
  };
  return (
    <FlippableCard id="goals" instanceId={`goals:${detail.goal.id}`}>
      {(variant) => (
        <LiveFace
          detail={detail}
          variant={variant}
          draft={draft}
          onDraft={setDraft}
          onSave={save}
          busy={write.isPending}
          error={
            write.error?.message ??
            (offline ? 'Showing the last loaded check. Reconnect to refresh.' : undefined)
          }
          onOpen={(section) =>
            router.push({ pathname: '/goal', params: { id: detail.goal.id, section } })
          }
        />
      )}
    </FlippableCard>
  );
}
export function GoalCard({ goalId }: { goalId?: string }) {
  const query = useGoals();
  const router = useRouter();
  const colors = useCardColors();
  const tile = useDeckCardLayout();
  const detail = query.data?.goals.find((item) => item.goal.id === goalId);
  if (detail) return <ExistingGoal key={detail.goal.id} detail={detail} offline={query.isError} />;
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.background },
        tile && { padding: 16, gap: 12 },
      ]}>
      <StudioText maxFontSizeMultiplier={1.6} size={12} muted bold>
        GOALS
      </StudioText>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ gap: 16 }}
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}>
        <Text
          maxFontSizeMultiplier={1.6}
          style={[
            styles.title,
            { color: colors.foreground },
            tile && { fontSize: 26, lineHeight: 30 },
          ]}>
          {query.isPending
            ? 'Getting your goals…'
            : query.isError
              ? 'Let’s try again.'
              : 'What do you want to achieve?'}
        </Text>
        <StudioText maxFontSizeMultiplier={1.6} size={17} muted>
          {query.isError
            ? 'Your goals couldn’t load. Reconnect and try again.'
            : 'Give it a timeframe. Lucid will quietly connect your everyday work to the bigger picture.'}
        </StudioText>
      </ScrollView>
      <StudioButton
        maxFontSizeMultiplier={1.6}
        label={query.isError ? 'Try again' : 'Create a goal'}
        busy={query.isPending}
        onPress={() => (query.isError ? void query.refetch() : router.push('/goal'))}
      />
    </View>
  );
}
const styles = StyleSheet.create({
  card: { flex: 1, padding: 24, borderRadius: 28, gap: 16, overflow: 'hidden' },
  title: { fontFamily: FONTS.bold, fontSize: 36, lineHeight: 39 },
  icon: { width: 48, minHeight: 48, paddingHorizontal: 0 },
});
