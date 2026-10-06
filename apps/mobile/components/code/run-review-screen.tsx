import * as React from 'react';
import { Stack } from 'expo-router';
import {
  DisclosureGroup,
  Host,
  List,
  Section,
  Text,
  TextField,
  useNativeState,
} from '@expo/ui/swift-ui';
import {
  listStyle,
  textSelection,
  font,
  frame,
  accessibilityLabel,
} from '@/lib/ui/modifiers';
import {
  ActionRow,
  useNativePalette,
} from '@/components/automations/nativeRows';
import { useNativeTextChange } from '@/hooks/useNativeTextChange';
import { useRunReview } from './use-run-review';

function Continuation({ state }: { state: ReturnType<typeof useRunReview> }) {
  const text = useNativeState(state.draft);
  useNativeTextChange(text, state.setDraft);
  return (
    <Section title="Continue in this workspace">
      <Text>
        Describe what to check or do next. Queued follow-ups remain held until
        you remove them or send new instructions.
      </Text>
      <TextField
        text={text}
        placeholder="Check whether the action finished, then…"
        axis="vertical"
        modifiers={[
          frame({ minHeight: 88 }),
          accessibilityLabel('New continuation instruction'),
        ]}
      />
      <ActionRow
        symbol="arrow.up.circle"
        label={state.saving ? 'Sending…' : 'Send continuation'}
        disabled={state.saving || !state.connected}
        onPress={() => void state.continueRun(text.get())}
      />
    </Section>
  );
}

export default function RunReviewScreen() {
  const state = useRunReview();
  const review = state.data;
  const palette = useNativePalette();
  const [showDiff, setShowDiff] = React.useState(false);
  return (
    <>
      <Stack.Screen options={{ title: 'Interrupted work' }} />
      <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
        <List modifiers={[listStyle('insetGrouped')]}>
          {!state.connected || state.error || state.saveError ? (
            <Section>
              <Text modifiers={[textSelection(true)]}>
                {state.saveError ??
                  state.error?.message ??
                  'Connect your computer to inspect its current workspace.'}
              </Text>
              <ActionRow
                symbol="arrow.clockwise"
                label="Refresh review"
                disabled={!state.connected || state.isFetching || state.saving}
                onPress={() => void state.refetch()}
              />
            </Section>
          ) : null}
          {!review ? (
            <Section>
              <Text>
                {state.isFetching
                  ? 'Reading saved progress and current files…'
                  : 'The review is not available yet.'}
              </Text>
            </Section>
          ) : (
            <>
              <Section title="Interrupted request">
                <Text modifiers={[textSelection(true)]}>{review.prompt}</Text>
              </Section>
              <Section title="What is known">
                <Text modifiers={[textSelection(true)]}>{review.evidence}</Text>
                {review.answer ? (
                  <Text modifiers={[textSelection(true)]}>{review.answer}</Text>
                ) : review.progress ? (
                  <Text modifiers={[textSelection(true)]}>
                    {review.progress}
                  </Text>
                ) : (
                  <Text>No response was saved before interruption.</Text>
                )}
                {review.tools.map((tool, i) => (
                  <Text key={i}>
                    {tool.name}: {tool.outcome ?? tool.phase}
                  </Text>
                ))}
              </Section>
              <Section title="What still needs checking">
                {review.unresolved.map((note, i) => (
                  <Text key={i} modifiers={[textSelection(true)]}>
                    {note}
                  </Text>
                ))}
              </Section>
              <Section title="Current workspace">
                <Text modifiers={[textSelection(true)]}>
                  {review.workspace ?? 'Workspace unavailable'}
                  {review.branch ? `\n${review.branch}` : ''}
                </Text>
                <Text modifiers={[textSelection(true)]}>
                  {review.inspectionError ??
                    (review.changes ||
                      'No uncommitted changes reported by Git.')}
                </Text>
                <ActionRow
                  symbol="arrow.clockwise"
                  label="Refresh inspection"
                  disabled={
                    !state.connected || state.isFetching || state.saving
                  }
                  onPress={() => void state.refetch()}
                />
                {review.diff ? (
                  <DisclosureGroup
                    label="Tracked changes"
                    isExpanded={showDiff}
                    onIsExpandedChange={setShowDiff}
                  >
                    <Text
                      modifiers={[
                        font({ family: 'monospace', size: 12 }),
                        textSelection(true),
                      ]}
                    >
                      {review.diff}
                    </Text>
                  </DisclosureGroup>
                ) : null}
              </Section>
              {review.continuedAt ? (
                <Section title="Continuation accepted">
                  <Text modifiers={[textSelection(true)]}>
                    {review.instruction}
                  </Text>
                  <Text>
                    Its progress is in the same conversation. The original
                    outcome remains recorded as uncertain.
                  </Text>
                </Section>
              ) : state.hydrated ? (
                <Continuation key={review.reviewId} state={state} />
              ) : null}
            </>
          )}
        </List>
      </Host>
    </>
  );
}
