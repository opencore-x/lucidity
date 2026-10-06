import * as React from 'react';
import { ScrollView } from 'react-native';
import { Stack } from 'expo-router';
import {
  Action,
  Copy,
  Field,
  Panel,
  useAutomationColors,
} from '@/components/automations/controls';
import { useRunReview } from './use-run-review';

export default function RunReviewScreen() {
  const state = useRunReview();
  const review = state.data;
  const colors = useAutomationColors();
  const [showDiff, setShowDiff] = React.useState(false);
  return (
    <>
      <Stack.Screen options={{ title: 'Interrupted work' }} />
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 100 }}
        keyboardShouldPersistTaps="handled"
      >
        {!state.connected || state.error || state.saveError ? (
          <Panel>
            <Copy>
              {state.saveError ??
                state.error?.message ??
                'Connect your computer to inspect its current workspace.'}
            </Copy>
            <Action
              label="Refresh review"
              disabled={!state.connected || state.isFetching || state.saving}
              onPress={() => void state.refetch()}
            />
          </Panel>
        ) : null}
        {!review ? (
          <Panel>
            <Copy>
              {state.isFetching
                ? 'Reading saved progress and current files…'
                : 'The review is not available yet.'}
            </Copy>
          </Panel>
        ) : (
          <>
            <Panel>
              <Copy title>Interrupted request</Copy>
              <Copy>{review.prompt}</Copy>
            </Panel>
            <Panel>
              <Copy title>What is known</Copy>
              <Copy>{review.evidence}</Copy>
              <Copy>
                {review.answer ??
                  (review.progress ||
                    'No response was saved before interruption.')}
              </Copy>
              {review.tools.map((tool, i) => (
                <Copy key={i}>
                  {tool.name}: {tool.outcome ?? tool.phase}
                </Copy>
              ))}
            </Panel>
            <Panel>
              <Copy title>What still needs checking</Copy>
              {review.unresolved.map((note, i) => (
                <Copy key={i}>{note}</Copy>
              ))}
            </Panel>
            <Panel>
              <Copy title>Current workspace</Copy>
              <Copy>
                {review.workspace ?? 'Workspace unavailable'}
                {review.branch ? `\n${review.branch}` : ''}
              </Copy>
              <Copy>
                {review.inspectionError ??
                  (review.changes || 'No uncommitted changes reported by Git.')}
              </Copy>
              <Action
                label="Refresh inspection"
                secondary
                disabled={!state.connected || state.isFetching || state.saving}
                onPress={() => void state.refetch()}
              />
              {review.diff ? (
                <>
                  <Action
                    label={
                      showDiff ? 'Hide tracked changes' : 'Show tracked changes'
                    }
                    secondary
                    onPress={() => setShowDiff(!showDiff)}
                  />
                  {showDiff ? <Copy>{review.diff}</Copy> : null}
                </>
              ) : null}
            </Panel>
            {review.continuedAt ? (
              <Panel>
                <Copy title>Continuation accepted</Copy>
                <Copy>{review.instruction}</Copy>
                <Copy>
                  Its progress is in the same conversation. The original outcome
                  remains recorded as uncertain.
                </Copy>
              </Panel>
            ) : state.hydrated ? (
              <Panel>
                <Copy title>Continue in this workspace</Copy>
                <Copy>
                  Describe what to check or do next. Queued follow-ups remain
                  held until you remove them or send new instructions.
                </Copy>
                <Field
                  label="New instruction"
                  value={state.draft}
                  onChangeText={state.setDraft}
                  multiline
                  editable={!state.saving}
                />
                <Action
                  label={state.saving ? 'Sending…' : 'Send continuation'}
                  disabled={state.saving || !state.connected}
                  onPress={() => void state.continueRun(state.draft)}
                />
              </Panel>
            ) : null}
          </>
        )}
      </ScrollView>
    </>
  );
}
