import * as React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Stack } from 'expo-router';
import {
  Action,
  Copy,
  Field,
  Panel,
  useAutomationColors,
} from '@/components/automations/controls';
import { useRunReview } from './use-run-review';

function Detail({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const [expanded, setExpanded] = React.useState(false);
  const colors = useAutomationColors();
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <View style={{ gap: expanded ? 12 : 0 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={label}
        onPress={() => setExpanded((value) => !value)}
        style={({ pressed }) => ({
          minHeight: 48,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          opacity: pressed ? 0.6 : 1,
        })}
      >
        <Text style={{ flex: 1, color: colors.text, fontSize: 16 }}>
          {label}
        </Text>
        <Chevron size={20} color={colors.muted} accessible={false} />
      </Pressable>
      {expanded ? children : null}
    </View>
  );
}

function Code({ children }: { children: string }) {
  const colors = useAutomationColors();
  return (
    <Text
      selectable
      style={{
        fontFamily: 'monospace',
        fontSize: 13,
        lineHeight: 20,
        color: colors.text,
      }}
    >
      {children}
    </Text>
  );
}

export default function RunReviewScreen() {
  const state = useRunReview();
  const review = state.data;
  const colors = useAutomationColors();
  const insets = useSafeAreaInsets();
  return (
    <>
      <Stack.Screen options={{ title: 'Interrupted work' }} />
      <ScrollView
        style={{ flex: 1, backgroundColor: colors.bg }}
        contentContainerStyle={{
          padding: 16,
          gap: 16,
          paddingBottom: insets.bottom + 24,
        }}
        keyboardShouldPersistTaps="handled"
      >
        {!state.connected || state.error ? (
          <Panel>
            <Copy>
              {state.error?.message ??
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
              <Copy title>Review before continuing</Copy>
              <Copy muted>
                Some actions may have finished. Check the saved work before
                sending a new instruction.
              </Copy>
            </Panel>
            <Panel>
              <Copy title>Saved work</Copy>
              <Detail label="Original request">
                <Copy>{review.prompt}</Copy>
              </Detail>
              <Detail
                label={review.answer ? 'Recovered answer' : 'Saved response'}
              >
                <Copy>
                  {review.answer ??
                    (review.progress ||
                      'No response was saved before interruption.')}
                </Copy>
              </Detail>
              <Detail label="What still needs checking">
                <Copy>{review.evidence}</Copy>
                {review.unresolved.map((note, i) => (
                  <Copy key={i}>{note}</Copy>
                ))}
                {review.tools.map((tool, i) => (
                  <Copy key={`tool-${i}`} muted>
                    {tool.name}: {tool.outcome ?? tool.phase}
                  </Copy>
                ))}
              </Detail>
              <Detail label="Current workspace">
                <Copy>{review.branch || 'No branch reported'}</Copy>
                <Copy muted>{review.workspace ?? 'Workspace unavailable'}</Copy>
                <Code>
                  {review.inspectionError ??
                    (review.changes ||
                      'No uncommitted changes reported by Git.')}
                </Code>
              </Detail>
              {review.diff ? (
                <Detail label="Tracked changes">
                  <Code>{review.diff}</Code>
                </Detail>
              ) : null}
              <Action
                label={state.isFetching ? 'Refreshing…' : 'Refresh review'}
                secondary
                disabled={!state.connected || state.isFetching || state.saving}
                onPress={() => void state.refetch()}
              />
            </Panel>
            {review.inspectionError ? (
              <Panel>
                <Copy title>Check the workspace</Copy>
                <Copy>{review.inspectionError}</Copy>
              </Panel>
            ) : null}
            {state.saveError ? (
              <Panel>
                <Copy title>Couldn’t send instruction</Copy>
                <Copy>{state.saveError}</Copy>
              </Panel>
            ) : null}
            {review.continuedAt ? (
              <Panel>
                <Copy title>Continuation accepted</Copy>
                <Copy>{review.instruction}</Copy>
                <Copy muted>
                  Follow its progress in the same conversation. Queued
                  follow-ups remain on hold.
                </Copy>
              </Panel>
            ) : state.hydrated ? (
              <Panel>
                <Copy title>Next instruction</Copy>
                <Field
                  label="New instruction"
                  value={state.draft}
                  onChangeText={state.setDraft}
                  multiline
                  placeholder="Describe what to check or do next…"
                  editable={!state.saving}
                />
                <Action
                  label={state.saving ? 'Sending…' : 'Send continuation'}
                  disabled={state.saving || !state.connected}
                  onPress={() => void state.continueRun(state.draft)}
                />
                <Copy muted>
                  Queued follow-ups stay on hold. Remove them or send each as a
                  new instruction after checking the outcome.
                </Copy>
              </Panel>
            ) : null}
          </>
        )}
      </ScrollView>
    </>
  );
}
