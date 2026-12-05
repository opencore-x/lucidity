import * as React from 'react';
import {
  Host,
  RNHostView,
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
import {
  agentModelChoices,
  agentModelDescription,
  findAgentModel,
} from '@/lib/agentModels';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useModelSheetStore } from '@/stores/modelSheetStore';
import { useModelSheetSettings } from '@/hooks/useModelSheetSettings';
import { ModelEffortSlider } from './ModelEffortSlider';
import { effortLabel } from '@lucidity/shared';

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

function EffortRow(props: React.ComponentProps<typeof ModelEffortSlider>) {
  const [preview, setPreview] = React.useState<string>();
  return (
    <VStack alignment="leading" spacing={0}>
      <HStack spacing={8}>
        <Text>Reasoning effort</Text>
        <Spacer />
        <Text modifiers={[foregroundStyle(props.muted)]}>{preview ?? effortLabel(props.effort)}</Text>
      </HStack>
      <VStack modifiers={[frame({ maxWidth: Infinity, height: 44 })]}>
        <RNHostView>
          <ModelEffortSlider {...props} onPreview={setPreview} />
        </RNHostView>
      </VStack>
    </VStack>
  );
}

export function GlobalModelSheet() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';
  const muted = scheme === 'dark' ? '#AEAEB2' : '#48484A';
  const color = scheme === 'dark' ? '#F5F5F5' : '#202124';
  const { isPresented, close, role } = useModelSheetStore();
  const {
    ready, scoped, saving, provider, catalog, model, effort, writable, setProvider, setModel, setEffort,
    error: settingsError, refresh: refreshSettings,
  } = useModelSheetSettings();
  const { models, error, loading, refreshing, refresh, availability } = catalog;
  const enabled = ready && writable.canSend && !saving;
  const canChoose = enabled && availability.canSend && models.length > 0;
  const notice = !writable.canSend ? writable : !availability.canSend ? availability : null;

  return (
    <Host style={{ position: 'absolute' }} pointerEvents="none" colorScheme={scheme}>
      <BottomSheet
        isPresented={isPresented}
        onIsPresentedChange={(open) => { if (!open) close(); }}>
        <Group modifiers={[presentationDetents(['medium', 'large']), presentationDragIndicator('visible')]}>
          <VStack spacing={0} modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
            <HStack spacing={12} modifiers={[padding({ top: 24, bottom: 12, horizontal: 20 })]}>
              <Text modifiers={[font({ size: 20, weight: 'semibold' }), fixedSize({ horizontal: false, vertical: true })]}>
                {role === 'chat' ? 'Chat & Voice model' : scoped ? 'Conversation model' : 'Coding model'}
              </Text>
              <Spacer />
              {saving ? <ProgressView /> : null}
              <Button label="Done" onPress={close} modifiers={[accessibilityIdentifier('model-picker-done')]} />
            </HStack>
            <Form modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
              {notice || !ready || settingsError ? (
                <Section>
                  {notice ? (
                    <Text modifiers={[fixedSize({ horizontal: false, vertical: true })]}>
                      {notice.title}. {notice.detail}
                    </Text>
                  ) : null}
                  {!ready && !notice && !settingsError ? <Text>Loading settings…</Text> : null}
                  {settingsError ? (
                    <>
                      <Text>{settingsError}</Text>
                      <Button label="Retry loading settings" onPress={refreshSettings} />
                    </>
                  ) : null}
                </Section>
              ) : null}
              <Section title="Agent" footer={
                <Text>{scoped
                  ? 'Model and effort changes apply only to this conversation.'
                  : 'New conversations use this agent. Existing conversations keep theirs.'}</Text>
              }>
                {scoped ? <Text>{provider === 'claude' ? 'Claude' : 'Codex'}</Text> : (
                  <Picker label="Agent" selection={provider} onSelectionChange={(value) => setProvider(role, value)}
                    modifiers={[pickerStyle('segmented'), disabled(!enabled)]}>
                    <Text modifiers={[tag('claude')]}>Claude</Text>
                    <Text modifiers={[tag('codex')]}>Codex</Text>
                  </Picker>
                )}
              </Section>
              <Section>
                <EffortRow key={`${provider}:${model}`} provider={provider} model={findAgentModel(models, model)}
                  effort={effort} enabled={canChoose} color={color} muted={muted} onChange={(value) => setEffort(role, value)} />
              </Section>
              <Section>
                <HStack spacing={8}>
                  <Text modifiers={[font({ size: 16, weight: 'semibold' })]}>Model</Text>
                  <Spacer />
                  <Button onPress={refresh} modifiers={[
                    buttonStyle('plain'), disabled(refreshing || !availability.canSend),
                    accessibilityLabel('Reload models'), accessibilityIdentifier('reload-models'),
                  ]}>
                    <HStack modifiers={[frame({ minWidth: 44, minHeight: 44 }), contentShape(shapes.rectangle())]}>
                      {refreshing ? <ProgressView /> : <Image systemName="arrow.clockwise" size={16} color={accent} />}
                    </HStack>
                  </Button>
                </HStack>
                {loading ? <Text>Loading models…</Text> : null}
                {error ? <Text>{error}</Text> : null}
                {agentModelChoices(models, model).map((option) => (
                  <OptionRow key={option.id} id={`model-${option.id}`} label={option.label}
                    blurb={agentModelDescription(option, models)} selected={option.id === model} accent={accent} muted={muted}
                    enabled={canChoose && (option.id === 'default' || !!findAgentModel(models, option.id))} onPress={() => setModel(role, option.id, option)} />
                ))}
              </Section>
            </Form>
          </VStack>
        </Group>
      </BottomSheet>
    </Host>
  );
}
