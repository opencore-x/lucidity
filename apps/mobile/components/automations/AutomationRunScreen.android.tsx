import * as React from 'react';
import { Alert, Linking, View, Image } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { type AutomationCommand, AUTOMATION_SOURCE_LABELS } from '@lucidity/shared';
import { useAutomationStore } from '@/stores/automationStore';
import { useComputerAvailability } from '@/stores/computerStore';
import { Action, Copy, Field, Page, Panel, row, runRoute } from './controls';

export default function AutomationRunScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const state = useAutomationStore();
  const available = useComputerAvailability('automation');
  const run = state.snapshot?.runs.find((run) => run.id === id);
  const [feedback, setFeedback] = React.useState('');
  const [showReferences, setShowReferences] = React.useState(false);
  const disabled = state.saving || !available.canSend;
  const act = async (command: AutomationCommand) => {
    try {
      const result = await state.command(command);
      if (result.message) Alert.alert('Saved', result.message);
      if (result.runId) router.push(runRoute(result.runId));
      else await state.refresh({ runId: id });
    } catch (error) {
      Alert.alert('Could not update run', error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <Page title={run?.jobName ?? 'Automation run'} runId={id}>
      {!run ? (
        <Panel>
          <Copy>
            {state.loading
              ? 'Loading run…'
              : 'This run is not saved on this device yet. Connect your computer and refresh.'}
          </Copy>
        </Panel>
      ) : (
        <>
          <Panel>
            <Copy title>{run.status.replaceAll('_', ' ')}</Copy>
            <Copy muted>
              {new Date(run.startedAt).toLocaleString()} · {run.stage}
            </Copy>
            <Copy>{run.summary}</Copy>
            {run.error && <Copy>{run.error}</Copy>}
            {run.durationMs !== undefined && (
              <Copy muted>
                {Math.round(run.durationMs / 1000)} seconds
                {run.costUsd !== undefined ? ` · $${run.costUsd.toFixed(3)} reported usage` : ''}
              </Copy>
            )}
            {run.branch && <Copy>Branch · {run.branch}</Copy>}
            {run.pullRequestUrl && (
              <Action
                label="Open draft PR"
                onPress={() => void Linking.openURL(run.pullRequestUrl!)}
              />
            )}
            <Copy muted>Run {run.id}</Copy>
            {run.status === 'running' && (
              <Action
                label="Cancel run"
                secondary
                disabled={disabled}
                onPress={() => void act({ action: 'cancel', runId: id })}
              />
            )}
            {run.parentRunId && (
              <Action
                label="Open previous run"
                secondary
                onPress={() => router.push(runRoute(run.parentRunId!))}
              />
            )}
          </Panel>
          {run.workflow && (
            <Panel>
              <Copy title>Saved progress</Copy>
              <Copy>Attempt {run.workflow.attempts}{run.workflow.attempts > 1 ? ', resumed from saved work' : ''}</Copy>
              {run.workflow.steps.map((step) => (
                <Copy key={step.key}>{step.key}: {step.status}{step.attempts > 1 ? ` (attempt ${step.attempts})` : ''}{step.error ? `\n${step.error}` : ''}</Copy>
              ))}
              {run.workflow.possibleAdditionalCost && <Copy muted>Interrupted generation may have incurred additional model usage.</Copy>}
            </Panel>
          )}
          {run.input && (
            <Panel>
              <Copy title>Sources and brief</Copy>
              <Copy>{run.input.brief}</Copy>
              <Copy muted>
                {run.input.provider} · {run.input.model}
              </Copy>
              {run.input.workflow === 'agent' ? (
                <Copy muted>
                  Sources ·{' '}
                  {run.input.sources.map((source) => AUTOMATION_SOURCE_LABELS[source]).join(', ') ||
                    'Your instructions'}
                </Copy>
              ) : (
                <View style={row}>
                  {run.input.pinterestUrl && (
                    <Action
                      label="Pinterest board"
                      secondary
                      onPress={() => {
                        if (run.input?.workflow === 'ui-designer' && run.input.pinterestUrl)
                          void Linking.openURL(run.input.pinterestUrl);
                      }}
                    />
                  )}
                  <Action
                    label="Figma file"
                    secondary
                    onPress={() => {
                      if (run.input?.workflow === 'ui-designer')
                        void Linking.openURL(run.input.figmaUrl);
                    }}
                  />
                </View>
              )}
            </Panel>
          )}
          {run.referenceStudy && (
            <Panel>
              <Copy title>What the designer learned</Copy>
              <Copy muted>
                Studied {run.referenceStudy.studied} of {run.referenceStudy.discovered} pins in the
                public sample · {run.referenceStudy.reused} reused from visual memory. This is
                recent feed coverage, not the entire board.
              </Copy>
              {run.referenceStudy.families.map((family, index) => (
                <View key={`${family.name}-${index}`} style={{ gap: 4 }}>
                  <Copy title>{family.name}</Copy>
                  <Copy>{family.description}</Copy>
                  <Copy muted>
                    {family.confidence} confidence · {family.sources.length} references
                  </Copy>
                </View>
              ))}
              <Copy muted>
                These are inferred visual patterns. Your explicit preferences and product rules
                remain separate.
              </Copy>
              <Action
                secondary
                label={
                  showReferences ? 'Hide reference observations' : 'Show reference observations'
                }
                onPress={() => setShowReferences((value) => !value)}
              />
              {showReferences &&
                run.referenceStudy.observations.map((observation) => (
                  <View key={observation.source} style={{ gap: 4 }}>
                    <Copy>{observation.summary}</Copy>
                    <Copy muted>{observation.transferableIdeas.join(' · ')}</Copy>
                    <Action
                      secondary
                      label="Open reference"
                      onPress={() => void Linking.openURL(observation.source)}
                    />
                  </View>
                ))}
            </Panel>
          )}
          {run.critiques?.map((critique, index) => (
            <Panel key={index}>
              <Copy title>
                Automated visual check {index + 1} ·{' '}
                {critique.verdict === 'pass' ? 'Passed' : 'Changes needed'}
              </Copy>
              <Copy>{critique.summary}</Copy>
              {critique.issues.map((issue, issueIndex) => (
                <Copy key={issueIndex}>
                  {issue.directionId}: {issue.issue} {issue.change}
                </Copy>
              ))}
            </Panel>
          ))}
          {run.directions.map((direction) => (
            <Panel key={direction.id}>
              <Copy title>
                {direction.id} · {direction.title}
              </Copy>
              {direction.previewUrl && (
                <Image
                  source={{ uri: direction.previewUrl }}
                  accessibilityLabel={`${direction.title} preview`}
                  resizeMode="contain"
                  style={{ width: '100%', aspectRatio: 4 / 3, borderRadius: 12 }}
                />
              )}
              <Copy>{direction.description}</Copy>
              <View style={row}>
                <Action
                  label="Open in Figma"
                  secondary
                  onPress={() => void Linking.openURL(direction.figmaUrl)}
                />
                {['needs_review', 'approved'].includes(run.status) &&
                  run.stage !== 'implementation' && (
                    <Action
                      label={
                        run.selectedDirectionId === direction.id
                          ? 'Selected direction'
                          : 'Choose this direction'
                      }
                      disabled={disabled || run.selectedDirectionId === direction.id}
                      onPress={() =>
                        void act({
                          action: 'review',
                          runId: id,
                          decision: 'approve',
                          directionId: direction.id,
                        })
                      }
                    />
                  )}
              </View>
            </Panel>
          ))}
          {run.tasteDraft && (
            <Panel>
              <Copy title>Your taste · draft</Copy>
              <Copy>{run.tasteDraft}</Copy>
            </Panel>
          )}
          {run.designDraft && (
            <Panel>
              <Copy title>Product guidance · draft</Copy>
              <Copy>{run.designDraft}</Copy>
            </Panel>
          )}
          {run.stage === 'taste' &&
            run.tasteDraft &&
            run.designDraft &&
            run.status === 'needs_review' && (
              <Action
                label={
                  run.input?.repoId ? 'Save guidance to project' : 'Save guidance to automation'
                }
                disabled={disabled}
                onPress={() => void act({ action: 'save-guidance', runId: id })}
              />
            )}
          {run.feedback.length > 0 && (
            <Panel>
              <Copy title>Feedback</Copy>
              {run.feedback.map((entry, index) => (
                <View key={`${entry.at}-${index}`} style={{ gap: 4 }}>
                  <Copy muted>{new Date(entry.at).toLocaleString()}</Copy>
                  <Copy>{entry.text}</Copy>
                </View>
              ))}
            </Panel>
          )}
          {run.stage !== 'builtin' &&
            run.stage !== 'implementation' &&
            run.status !== 'running' && (
              <Panel>
                <Field
                  label="Request changes"
                  multiline
                  placeholder={
                    run.stage === 'agent'
                      ? 'Focus on deadlines next week and shorten the summary…'
                      : 'Use B’s layout with A’s colours…'
                  }
                  value={feedback}
                  onChangeText={setFeedback}
                />
                <Copy muted>
                  {run.stage === 'agent'
                    ? 'Feedback is saved and used for the revision. Edit the automation to change its ongoing instructions.'
                    : 'Feedback applies to this design. To change lasting preferences, study your taste again and save the revised guidance.'}
                </Copy>
                <Action
                  label="Create revision"
                  disabled={disabled || !feedback.trim()}
                  onPress={() => void act({ action: 'revise', runId: id, feedback })}
                />
              </Panel>
            )}
          {run.status === 'approved' &&
            run.selectedDirectionId &&
            run.input?.repoId &&
            run.stage !== 'implementation' && (
              <Panel>
                <Copy title>Implement this design</Copy>
                <Copy muted>
                  Implement the selected direction in a dedicated branch, run checks, and request a
                  draft PR for review.
                </Copy>
                <Action
                  label="Implement selected design"
                  disabled={disabled}
                  onPress={() => void act({ action: 'implement', runId: id })}
                />
              </Panel>
            )}
          {['failed', 'cancelled', 'interrupted', 'skipped'].includes(run.status) &&
            run.stage !== 'implementation' && (
              <Action
                label="Run again"
                disabled={disabled}
                onPress={() =>
                  void act({
                    action: 'run',
                    jobId: run.jobId,
                    stage:
                      run.stage === 'agent' ? 'agent' : run.stage === 'taste' ? 'taste' : 'design',
                  })
                }
              />
            )}
          {!run.acknowledgedAt &&
            (['failed', 'interrupted'].includes(run.status) ||
              (run.stage === 'agent' && run.status === 'needs_review')) && (
              <Action
                label="Mark reviewed"
                secondary
                disabled={disabled}
                onPress={() => void act({ action: 'acknowledge', runId: id })}
              />
            )}
          {!['running', 'archived'].includes(run.status) && (
            <Action
              label="Archive run"
              secondary
              disabled={disabled}
              onPress={() => void act({ action: 'review', runId: id, decision: 'archive' })}
            />
          )}
        </>
      )}
    </Page>
  );
}
