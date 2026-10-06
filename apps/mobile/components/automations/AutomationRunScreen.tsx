import * as React from 'react';
import { Alert, Linking } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import {
  DisclosureGroup,
  HStack,
  Host,
  Image,
  List,
  Section,
  Spacer,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  aspectRatio,
  clipShape,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  listStyle,
  padding,
  refreshable,
  textSelection,
} from '@/lib/ui/modifiers';
import {
  AUTOMATION_SOURCE_LABELS,
  type AutomationCommand,
  type AutomationRun,
} from '@lucidity/shared';
import { useAutomationStore } from '@/stores/automationStore';
import { useComputerAvailability } from '@/stores/computerStore';
import { useRemoteImageUri } from '@/hooks/useRemoteImageUri';
import { MarkdownView } from '@/components/native/MarkdownView';
import {
  RUN_STATUS,
  inSentence,
  runRoute,
  useAutomationRefresh,
  whenPast,
} from './automationShared';
import { ActionRow, FormField, ListRow, MUTED, useNativePalette } from './nativeRows';

type Direction = AutomationRun['directions'][number];

function Preview({ url, title }: { url: string; title: string }) {
  const uri = useRemoteImageUri(url);
  if (!uri) return null;
  return (
    <Image
      uiImage={uri}
      modifiers={[
        frame({ maxWidth: Infinity }),
        aspectRatio({ ratio: 4 / 3, contentMode: 'fit' }),
        clipShape('roundedRectangle', 12),
        accessibilityLabel(`${title} preview`),
      ]}
    />
  );
}

function ValueRow({ label, value }: { label: string; value: string }) {
  return (
    <HStack>
      <Text>{label}</Text>
      <Spacer />
      <Text modifiers={[foregroundStyle(MUTED), lineLimit(1), textSelection(true)]}>{value}</Text>
    </HStack>
  );
}

function openLink(url: string) {
  void Linking.openURL(url).catch(() =>
    Alert.alert('Couldn’t open the link', 'Try again when your phone is online.')
  );
}

export default function AutomationRunScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const state = useAutomationStore();
  useAutomationRefresh(id);
  const available = useComputerAvailability('automation');
  const palette = useNativePalette();
  const [feedback, setFeedback] = React.useState('');
  const [feedbackKey, setFeedbackKey] = React.useState(0);
  const [open, setOpen] = React.useState<Record<string, boolean>>({});
  const disclosure = (name: string) => ({
    isExpanded: !!open[name],
    onIsExpandedChange: (expanded: boolean) => setOpen((all) => ({ ...all, [name]: expanded })),
  });

  const run = state.snapshot?.runs.find((entry) => entry.id === id);
  const disabled = state.saving || !available.canSend;
  const act = async (command: AutomationCommand) => {
    try {
      const result = await state.command(command);
      if (result.message) Alert.alert('Saved', result.message);
      if (result.runId) router.push(runRoute(result.runId));
      else await state.refresh({ runId: id });
      return true;
    } catch (error) {
      Alert.alert('Could not update run', error instanceof Error ? error.message : String(error));
      return false;
    }
  };

  if (!run) {
    return (
      <>
        <Stack.Screen options={{ title: 'Run' }} />
        <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
          <List modifiers={[listStyle('insetGrouped')]}>
            <Section>
              <Text modifiers={[foregroundStyle(MUTED)]}>
                {state.loading
                  ? 'Loading…'
                  : 'This run isn’t on this phone yet. Connect your computer and pull to refresh.'}
              </Text>
            </Section>
          </List>
        </Host>
      </>
    );
  }

  const look = RUN_STATUS[run.status];
  const meta = [
    whenPast(run.startedAt),
    run.durationMs !== undefined
      ? run.durationMs < 60_000
        ? `${Math.round(run.durationMs / 1000)} s`
        : `${Math.round(run.durationMs / 60_000)} min`
      : null,
    run.costUsd !== undefined ? `$${run.costUsd.toFixed(2)}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const reviewable =
    ['needs_review', 'approved'].includes(run.status) && run.stage !== 'implementation';
  const canRetry =
    ['failed', 'cancelled', 'interrupted', 'skipped'].includes(run.status) &&
    run.stage !== 'implementation';
  const canAcknowledge =
    !run.acknowledgedAt &&
    (['failed', 'interrupted'].includes(run.status) ||
      (run.stage === 'agent' && run.status === 'needs_review'));
  const canRevise =
    run.stage !== 'builtin' && run.stage !== 'implementation' && run.status !== 'running';
  const canImplement =
    run.status === 'approved' &&
    !!run.selectedDirectionId &&
    !!run.input?.repoId &&
    run.stage !== 'implementation';
  const canSaveGuidance =
    run.stage === 'taste' && !!run.tasteDraft && !!run.designDraft && run.status === 'needs_review';
  const retryStage = run.stage === 'agent' ? 'agent' : run.stage === 'taste' ? 'taste' : 'design';

  const direction = (entry: Direction) => (
    <Section key={entry.id} title={`${entry.id} · ${entry.title}`}>
      {entry.previewUrl ? <Preview url={entry.previewUrl} title={entry.title} /> : null}
      {entry.description ? <Text modifiers={[lineLimit(6)]}>{entry.description}</Text> : null}
      <ListRow
        symbol="arrow.up.right.square"
        title="Open in Figma"
        chevron={false}
        onPress={() => openLink(entry.figmaUrl)}
      />
      {reviewable ? (
        run.selectedDirectionId === entry.id ? (
          <ListRow symbol="checkmark.circle.fill" symbolColor={palette.green} title="Chosen" />
        ) : (
          <ActionRow
            symbol="checkmark.circle"
            label="Choose this direction"
            disabled={disabled}
            onPress={() =>
              void act({ action: 'review', runId: id, decision: 'approve', directionId: entry.id })
            }
          />
        )
      ) : null}
    </Section>
  );

  return (
    <>
      <Stack.Screen options={{ title: run.jobName }} />
      <Host style={{ flex: 1 }} colorScheme={palette.scheme}>
        <List
          modifiers={[
            listStyle('insetGrouped'),
            padding({ horizontal: palette.gutter }),
            refreshable(() => state.refresh({ runId: id })),
          ]}>
          {run.workflow ? (
            <Section title="Saved progress">
              <Text>Attempt {run.workflow.attempts}{run.workflow.attempts > 1 ? ', resumed from saved work' : ''}</Text>
              {run.workflow.steps.map((step) => (
                <Text key={step.key} modifiers={[textSelection(true)]}>
                  {step.key}: {step.status}{step.attempts > 1 ? ` (attempt ${step.attempts})` : ''}{step.error ? `\n${step.error}` : ''}
                </Text>
              ))}
              {run.workflow.possibleAdditionalCost ? <Text>Interrupted generation may have incurred additional model usage.</Text> : null}
            </Section>
          ) : null}
          <Section>
            <ListRow
              busy={run.status === 'running'}
              symbol={look.symbol}
              symbolColor={palette.tone(look.tone)}
              title={look.label}
              subtitle={meta}
            />
            {run.status === 'running' ? (
              <ActionRow
                symbol="stop.circle"
                label="Stop run"
                color={palette.red}
                disabled={disabled}
                onPress={() => void act({ action: 'cancel', runId: id })}
              />
            ) : null}
            {canAcknowledge ? (
              <ActionRow
                symbol="checkmark"
                label="Mark as reviewed"
                disabled={disabled}
                onPress={() => void act({ action: 'acknowledge', runId: id })}
              />
            ) : null}
            {canRetry ? (
              <ActionRow
                symbol="arrow.clockwise"
                label="Run again"
                disabled={disabled}
                onPress={() => void act({ action: 'run', jobId: run.jobId, stage: retryStage })}
              />
            ) : null}
            {canSaveGuidance ? (
              <ActionRow
                symbol="square.and.arrow.down"
                label={run.input?.repoId ? 'Save guidance to project' : 'Save guidance'}
                disabled={disabled}
                onPress={() => void act({ action: 'save-guidance', runId: id })}
              />
            ) : null}
            {canImplement ? (
              <ActionRow
                symbol="hammer"
                label="Build the chosen design"
                disabled={disabled}
                onPress={() => void act({ action: 'implement', runId: id })}
              />
            ) : null}
            {run.pullRequestUrl ? (
              <ListRow
                symbol="arrow.triangle.pull"
                title="Open draft pull request"
                subtitle={run.branch}
                chevron={false}
                onPress={() => openLink(run.pullRequestUrl!)}
              />
            ) : null}
          </Section>

          {run.error ? (
            <Section title="What went wrong">
              <Text modifiers={[textSelection(true)]}>{run.error}</Text>
            </Section>
          ) : null}

          {run.summary ? (
            <Section title={run.stage === 'agent' ? 'Result' : 'Summary'}>
              <MarkdownView content={run.summary} dark={palette.scheme === 'dark'} />
            </Section>
          ) : null}

          {run.directions.map(direction)}

          {run.critiques?.length ? (
            <Section>
              <DisclosureGroup label="Automated checks" {...disclosure('checks')}>
                {run.critiques.map((critique, index) => (
                  <VStack key={index} alignment="leading" spacing={4}>
                    <Text
                      modifiers={[
                        font({ weight: 'semibold' }),
                        foregroundStyle(
                          critique.verdict === 'pass' ? palette.green : palette.orange
                        ),
                      ]}>
                      {critique.verdict === 'pass' ? 'Passed' : 'Changes needed'}
                    </Text>
                    <Text>{critique.summary}</Text>
                    {critique.issues.map((issue, issueIndex) => (
                      <Text
                        key={issueIndex}
                        modifiers={[font({ size: 14 }), foregroundStyle(MUTED)]}>
                        {`${issue.directionId}: ${issue.issue} ${issue.change}`}
                      </Text>
                    ))}
                  </VStack>
                ))}
              </DisclosureGroup>
            </Section>
          ) : null}

          {run.referenceStudy ? (
            <Section
              footer={
                <Text>
                  {`Studied ${run.referenceStudy.studied} of ${run.referenceStudy.discovered} recent pins. These are inferred patterns, kept apart from your stated preferences.`}
                </Text>
              }>
              <DisclosureGroup label="What the designer learned" {...disclosure('study')}>
                {run.referenceStudy.families.map((family, index) => (
                  <VStack key={`${family.name}-${index}`} alignment="leading" spacing={4}>
                    <Text modifiers={[font({ weight: 'semibold' })]}>{family.name}</Text>
                    <Text modifiers={[lineLimit(4)]}>{family.description}</Text>
                    <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                      {`${family.confidence} confidence · ${family.sources.length} references`}
                    </Text>
                  </VStack>
                ))}
              </DisclosureGroup>
            </Section>
          ) : null}

          {run.tasteDraft || run.designDraft ? (
            <Section>
              {run.tasteDraft ? (
                <DisclosureGroup label="Your taste (draft)" {...disclosure('taste')}>
                  <MarkdownView content={run.tasteDraft} dark={palette.scheme === 'dark'} />
                </DisclosureGroup>
              ) : null}
              {run.designDraft ? (
                <DisclosureGroup label="Product guidance (draft)" {...disclosure('guidance')}>
                  <MarkdownView content={run.designDraft} dark={palette.scheme === 'dark'} />
                </DisclosureGroup>
              ) : null}
            </Section>
          ) : null}

          {canRevise ? (
            <Section
              title="Ask for changes"
              footer={
                <Text>
                  {run.stage === 'agent'
                    ? 'Lucid revises this result. To change what it does every time, edit the automation.'
                    : 'Applies to this design only.'}
                </Text>
              }>
              {run.feedback.map((entry, index) => (
                <VStack key={`${entry.at}-${index}`} alignment="leading" spacing={2}>
                  <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                    {whenPast(entry.at)}
                  </Text>
                  <Text>{entry.text}</Text>
                </VStack>
              ))}
              <FormField
                key={feedbackKey}
                initial=""
                multiline
                placeholder={
                  run.stage === 'agent' ? 'What should change?' : 'B’s layout, A’s colours…'
                }
                onChangeText={setFeedback}
              />
              <ActionRow
                symbol="arrow.up.circle.fill"
                label="Send"
                disabled={disabled || !feedback.trim()}
                onPress={() =>
                  void act({ action: 'revise', runId: id, feedback }).then((sent) => {
                    if (!sent) return;
                    setFeedback('');
                    setFeedbackKey((key) => key + 1);
                  })
                }
              />
            </Section>
          ) : null}

          <Section>
            <DisclosureGroup label="Details" {...disclosure('details')}>
              <ValueRow
                label="Started by"
                value={
                  run.trigger === 'manual'
                    ? 'You'
                    : run.trigger === 'catch-up'
                      ? 'Catch-up'
                      : 'Schedule'
                }
              />
              <ValueRow label="Started" value={new Date(run.startedAt).toLocaleString()} />
              {run.input ? (
                <ValueRow
                  label="Model"
                  value={`${run.input.provider === 'codex' ? 'Codex' : 'Claude'} · ${run.input.model}`}
                />
              ) : null}
              {run.input?.workflow === 'agent' ? (
                <ValueRow
                  label="Uses"
                  value={
                    run.input.sources
                      .map((source) => AUTOMATION_SOURCE_LABELS[source])
                      .join(', ') || 'Instructions only'
                  }
                />
              ) : null}
              {run.input?.workflow === 'ui-designer' ? (
                <ListRow
                  title="Figma file"
                  chevron={false}
                  onPress={() => {
                    if (run.input?.workflow === 'ui-designer') openLink(run.input.figmaUrl);
                  }}
                />
              ) : null}
              <ValueRow label="Run" value={run.id} />
              {run.parentRunId ? (
                <ListRow
                  title="Previous run"
                  onPress={() => router.push(runRoute(run.parentRunId!))}
                />
              ) : null}
            </DisclosureGroup>
          </Section>

          {!['running', 'archived'].includes(run.status) ? (
            <Section
              footer={
                run.status === 'needs_review' ? undefined : (
                  <Text>{`Finished ${inSentence(whenPast(run.finishedAt ?? run.startedAt))}.`}</Text>
                )
              }>
              <ActionRow
                symbol="archivebox"
                label="Archive"
                color={palette.red}
                disabled={disabled}
                onPress={() => void act({ action: 'review', runId: id, decision: 'archive' })}
              />
            </Section>
          ) : null}
        </List>
      </Host>
    </>
  );
}
