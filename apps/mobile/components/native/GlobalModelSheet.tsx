import * as React from 'react';
import {
  Host,
  BottomSheet,
  Group,
  VStack,
  HStack,
  Text,
  Image,
  Button,
  Spacer,
  Form,
  Section,
  Picker,
  ProgressView,
} from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  font,
  foregroundStyle,
  buttonStyle,
  presentationDetents,
  presentationDragIndicator,
  disabled,
  fixedSize,
  pickerStyle,
  tag,
  accessibilityIdentifier,
  accessibilityLabel,
  accessibilityValue,
  contentShape,
  shapes,
} from '@/lib/ui/modifiers';
import { effortLabel } from '@lucidity/shared';
import { useComputerAvailability } from '@/stores/computerStore';
import {
  agentModelChoices,
  agentEffortChoices,
  agentModelDescription,
  agentModelName,
  findAgentModel,
} from '@/lib/agentModels';
import { useAgentModels } from '@/hooks/useAgentModels';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useModelSheetStore } from '@/stores/modelSheetStore';
import { useModelSheetSettings } from '@/hooks/useModelSheetSettings';

/** A wrapping, full-width target with a reserved checkmark column. */
function OptionRow({
  label,
  blurb,
  selected,
  accent,
  muted,
  onPress,
  enabled,
  id,
}: {
  label: string;
  blurb?: string;
  selected: boolean;
  accent: string;
  muted: string;
  onPress: () => void;
  enabled: boolean;
  id: string;
}) {
  return (
    <Button
      onPress={onPress}
      modifiers={[
        buttonStyle('plain'),
        disabled(!enabled),
        accessibilityIdentifier(id),
        accessibilityLabel(label),
        accessibilityValue(selected ? 'Selected' : 'Not selected'),
      ]}>
      <HStack
        spacing={12}
        modifiers={[
          frame({ maxWidth: Infinity, minHeight: 44 }),
          padding({ vertical: 4 }),
          contentShape(shapes.rectangle()),
        ]}>
        <VStack
          alignment="leading"
          spacing={4}
          modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
          <Text modifiers={[font({ size: 17 }), fixedSize({ horizontal: false, vertical: true })]}>
            {label}
          </Text>
          {blurb ? (
            <Text
              modifiers={[
                font({ size: 13 }),
                foregroundStyle(muted),
                fixedSize({ horizontal: false, vertical: true }),
              ]}>
              {blurb}
            </Text>
          ) : null}
        </VStack>
        <HStack modifiers={[frame({ width: 20 })]}>
          {selected ? <Image systemName="checkmark" size={16} color={accent} /> : null}
        </HStack>
      </HStack>
    </Button>
  );
}

/** A single bounded sheet: native scrolling for the catalog and an inline effort page. */
export function GlobalModelSheet() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';
  const muted = scheme === 'dark' ? '#AEAEB2' : '#48484A';
  const { isPresented, level, close, onDismissed, drillToEffort, back, role } =
    useModelSheetStore();
  const {
    ready, scoped, saving, provider, model: currentModel, effort: currentEffort, writable, setProvider, setModel, setEffort,
    error: settingsError, refresh: refreshSettings,
  } = useModelSheetSettings();
  const availability = useComputerAvailability('models');
  const { models, error, loading, refresh } = useAgentModels(
    provider,
    isPresented && availability.canSend
  );
  const selected = findAgentModel(models, currentModel);
  const enabled = ready && writable.canSend && !saving;
  const notice = !writable.canSend ? writable : !availability.canSend ? availability : null;
  const effortPage = level === 1;

  return (
    <Host style={{ position: 'absolute' }} pointerEvents="none" colorScheme={scheme}>
      <BottomSheet
        isPresented={isPresented}
        onIsPresentedChange={(open) => {
          if (!open) close();
        }}
        onDismiss={onDismissed}>
        <Group
          modifiers={[
            presentationDetents(['medium', 'large']),
            presentationDragIndicator('visible'),
          ]}>
          <VStack spacing={0} modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
            <HStack spacing={12} modifiers={[padding({ top: 24, bottom: 12, horizontal: 20 })]}>
              {effortPage ? (
                <Button
                  label="Back"
                  onPress={back}
                  modifiers={[accessibilityIdentifier('model-picker-back')]}
                />
              ) : null}
              <Text
                modifiers={[
                  font({ size: 20, weight: 'semibold' }),
                  fixedSize({ horizontal: false, vertical: true }),
                ]}>
                {effortPage
                  ? 'Reasoning effort'
                  : role === 'chat'
                    ? 'Chat & Voice model'
                    : scoped ? 'Conversation model' : 'Coding model'}
              </Text>
              <Spacer />
              {saving ? <ProgressView /> : null}
              <Button
                label="Done"
                onPress={close}
                modifiers={[accessibilityIdentifier('model-picker-done')]}
              />
            </HStack>
            <Form
              key={effortPage ? 'effort' : 'models'}
              modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
              {notice ? (
                <Section>
                  <Text modifiers={[fixedSize({ horizontal: false, vertical: true })]}>
                    {notice.title}. {notice.detail}
                  </Text>
                </Section>
              ) : null}
              {!ready && !notice && !settingsError ? (
                <Section>
                  <Text>Loading settings…</Text>
                </Section>
              ) : null}
              {settingsError ? (
                <Section>
                  <Text>{settingsError}</Text>
                  <Button label="Retry loading settings" onPress={refreshSettings} />
                </Section>
              ) : null}
              {error ? (
                <Section>
                  <Text>{error}</Text>
                  <Button label="Retry loading models" onPress={refresh} />
                </Section>
              ) : null}
              {effortPage ? (
                <Section
                  title={agentModelName(models, currentModel) ?? 'Reasoning effort'}
                  footer={
                    <Text>
                      {scoped
                        ? 'Higher effort spends more time reasoning. Applies only to this conversation.'
                        : 'Higher effort spends more time reasoning. Applies to the next message using this provider.'}
                    </Text>
                  }>
                  {loading ? <ProgressView /> : null}
                  {agentEffortChoices(selected, currentEffort).map((option) => (
                    <OptionRow
                      key={option.value}
                      id={`effort-${option.value}`}
                      label={option.label}
                      blurb={option.blurb}
                      selected={option.value === currentEffort}
                      accent={accent}
                      muted={muted}
                      enabled={enabled && !loading}
                      onPress={() => setEffort(role, option.value)}
                    />
                  ))}
                </Section>
              ) : (
                <>
                  <Section
                    footer={
                      <Text>
                        {scoped
                          ? 'Model and effort changes apply only to this conversation.'
                          : 'New conversations use this provider. Existing conversations keep theirs.'}
                      </Text>
                    }>
                    {scoped ? <Text>{provider === 'claude' ? 'Claude' : 'Codex'}</Text> : (
                      <Picker
                        label="Provider"
                        selection={provider}
                        onSelectionChange={(value) => setProvider(role, value)}
                        modifiers={[pickerStyle('segmented'), disabled(!enabled)]}>
                        <Text modifiers={[tag('claude')]}>Claude</Text>
                        <Text modifiers={[tag('codex')]}>Codex</Text>
                      </Picker>
                    )}
                    <Button
                      onPress={drillToEffort}
                      modifiers={[
                        buttonStyle('plain'),
                        accessibilityIdentifier('model-picker-effort'),
                      ]}>
                      <HStack
                        spacing={8}
                        modifiers={[frame({ minHeight: 44 }), contentShape(shapes.rectangle())]}>
                        <Text>Effort</Text>
                        <Spacer />
                        <Text modifiers={[foregroundStyle(muted)]}>
                          {effortLabel(currentEffort)}
                        </Text>
                        <Image systemName="chevron.right" size={13} color={muted} />
                      </HStack>
                    </Button>
                  </Section>
                  <Section title="Model">
                    {loading ? (
                      <HStack spacing={10}>
                        <ProgressView />
                        <Text>Loading models…</Text>
                      </HStack>
                    ) : null}
                    {agentModelChoices(models, currentModel).map((option) => (
                      <OptionRow
                        key={option.id}
                        id={`model-${option.id}`}
                        label={option.label}
                        blurb={agentModelDescription(option, models)}
                        selected={option.id === currentModel}
                        accent={accent}
                        muted={muted}
                        enabled={enabled && !loading}
                        onPress={() => setModel(role, option.id, option)}
                      />
                    ))}
                  </Section>
                </>
              )}
            </Form>
          </VStack>
        </Group>
      </BottomSheet>
    </Host>
  );
}
