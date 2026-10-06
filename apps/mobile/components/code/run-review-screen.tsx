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
  foregroundStyle,
  padding,
  disabled,
} from '@/lib/ui/modifiers';
import {
  ActionRow,
  ListRow,
  useNativePalette,
} from '@/components/automations/nativeRows';
import { LARGE_TITLE_CONTENT_GAP } from '@/lib/headerConfig';
import { useNativeTextChange } from '@/hooks/useNativeTextChange';
import { useRunReview } from './use-run-review';

function Continuation({ state }: { state: ReturnType<typeof useRunReview> }) {
  const text = useNativeState(state.draft);
  useNativeTextChange(text, state.setDraft);
  return (
    <Section
      title="Next instruction"
      footer={
        <Text modifiers={[font({ size: 13 })]}>
          Queued follow-ups stay on hold. Remove them or send each as a new
          instruction after checking the outcome.
        </Text>
      }
    >
      <TextField
        text={text}
        placeholder="Describe what to check or do next…"
        axis="vertical"
        modifiers={[
          frame({ minHeight: 88 }),
          accessibilityLabel('New continuation instruction'),
          disabled(state.saving),
        ]}
      />
      <ActionRow
        symbol="arrow.up.circle"
        label={state.saving ? 'Sending…' : 'Send continuation'}
        busy={state.saving}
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
  const [open, setOpen] = React.useState<Record<string, boolean>>({});
  const disclosure = (key: string) => ({
    isExpanded: !!open[key],
    onIsExpandedChange: (expanded: boolean) =>
      setOpen((all) => ({ ...all, [key]: expanded })),
  });
  return (
    <>
      <Stack.Screen options={{ title: 'Interrupted work' }} />
      <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
        <List
          modifiers={[
            listStyle('insetGrouped'),
            font({ size: 17 }),
            padding({
              horizontal: palette.gutter,
              top: LARGE_TITLE_CONTENT_GAP,
            }),
          ]}
        >
          {!state.connected || state.error ? (
            <Section>
              <Text modifiers={[textSelection(true)]}>
                {state.error?.message ??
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
              <Section>
                <ListRow
                  wrap
                  symbol="exclamationmark.circle"
                  symbolColor={palette.orange}
                  title="Review before continuing"
                />
                <Text
                  modifiers={[font({ size: 15 }), foregroundStyle('secondary')]}
                >
                  Some actions may have finished. Check the saved work before
                  sending a new instruction.
                </Text>
              </Section>
              <Section title="Saved work">
                <DisclosureGroup
                  label="Original request"
                  {...disclosure('request')}
                >
                  <Text modifiers={[textSelection(true)]}>{review.prompt}</Text>
                </DisclosureGroup>
                <DisclosureGroup
                  label={review.answer ? 'Recovered answer' : 'Saved response'}
                  {...disclosure('response')}
                >
                  <Text modifiers={[textSelection(true)]}>
                    {review.answer ??
                      (review.progress ||
                        'No response was saved before interruption.')}
                  </Text>
                </DisclosureGroup>
                <DisclosureGroup
                  label="What still needs checking"
                  {...disclosure('checks')}
                >
                  <Text modifiers={[textSelection(true)]}>
                    {review.evidence}
                  </Text>
                  {review.unresolved.map((note, i) => (
                    <Text key={i} modifiers={[textSelection(true)]}>
                      {note}
                    </Text>
                  ))}
                  {review.tools.map((tool, i) => (
                    <Text
                      key={`tool-${i}`}
                      modifiers={[
                        font({ size: 15 }),
                        foregroundStyle('secondary'),
                        textSelection(true),
                      ]}
                    >
                      {tool.name}: {tool.outcome ?? tool.phase}
                    </Text>
                  ))}
                </DisclosureGroup>
                <DisclosureGroup
                  label="Current workspace"
                  {...disclosure('workspace')}
                >
                  <Text modifiers={[textSelection(true)]}>
                    {review.branch || 'No branch reported'}
                  </Text>
                  <Text
                    modifiers={[
                      font({ size: 13 }),
                      foregroundStyle('secondary'),
                      textSelection(true),
                    ]}
                  >
                    {review.workspace ?? 'Workspace unavailable'}
                  </Text>
                  <Text
                    modifiers={[
                      font({ design: 'monospaced', size: 13 }),
                      textSelection(true),
                    ]}
                  >
                    {review.inspectionError ??
                      (review.changes ||
                        'No uncommitted changes reported by Git.')}
                  </Text>
                </DisclosureGroup>
                {review.diff ? (
                  <DisclosureGroup
                    label="Tracked changes"
                    {...disclosure('diff')}
                  >
                    <Text
                      modifiers={[
                        font({ design: 'monospaced', size: 13 }),
                        textSelection(true),
                      ]}
                    >
                      {review.diff}
                    </Text>
                  </DisclosureGroup>
                ) : null}
                <ActionRow
                  symbol="arrow.clockwise"
                  label={state.isFetching ? 'Refreshing…' : 'Refresh review'}
                  busy={state.isFetching}
                  disabled={
                    !state.connected || state.isFetching || state.saving
                  }
                  onPress={() => void state.refetch()}
                />
              </Section>
              {review.inspectionError ? (
                <Section title="Check the workspace">
                  <Text modifiers={[textSelection(true)]}>
                    {review.inspectionError}
                  </Text>
                </Section>
              ) : null}
              {state.saveError ? (
                <Section title="Couldn’t send instruction">
                  <Text modifiers={[textSelection(true)]}>
                    {state.saveError}
                  </Text>
                </Section>
              ) : null}
              {review.continuedAt ? (
                <Section title="Continuation accepted">
                  <Text modifiers={[textSelection(true)]}>
                    {review.instruction}
                  </Text>
                  <Text
                    modifiers={[
                      font({ size: 15 }),
                      foregroundStyle('secondary'),
                    ]}
                  >
                    Follow its progress in the same conversation. Queued
                    follow-ups remain on hold.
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
