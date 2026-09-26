import * as React from 'react';
import { Alert } from 'react-native';
import {
  Section,
  Text,
  Toggle,
  Picker,
  HStack,
  VStack,
  Spacer,
  Button,
  Image,
  ProgressView,
  SwipeActions,
} from '@expo/ui/swift-ui';
import {
  pickerStyle,
  tag,
  foregroundStyle,
  font,
  frame,
  buttonStyle,
  progressViewStyle,
  disabled,
  padding,
  accessibilityLabel,
  contentShape,
  shapes,
} from '@/lib/ui/modifiers';
import { useEnvStore } from '@/stores/envStore';
import { useVoiceModels } from '@/hooks/useVoiceModels';
import { useKokoroStatus } from '@/lib/voice/tts/kokoroBridge';
import { deleteKokoroModel } from '@/lib/voice/tts/kokoroModel';
import { stopAloud } from '@/lib/voice/tts/speaker';
import { useVoicePreview } from '@/hooks/useVoicePreview';
import type { VoiceModel } from '@/lib/voice/types';
import {
  kokoroDetail,
  rateTag,
  rateValue,
  useCompilePhase,
  voiceModelName,
  voiceModelSize,
  KOKORO_VOICES,
  SPOKEN_REPLIES_FOOTER,
  TALK_FOOTER,
} from './voiceSettings';

const MUTED = '#8E8E93';

/** Title and detail on the left, one control on the right, and an optional bar underneath. */
function StatusRow({
  title,
  detail,
  trailing,
  progress,
}: {
  title: string;
  detail: string;
  trailing?: React.ReactNode;
  /** Omit for no bar, `null` for an indeterminate one. */
  progress?: number | null;
}) {
  return (
    <VStack alignment="leading" spacing={10} modifiers={[padding({ vertical: 4 })]}>
      <HStack spacing={16}>
        <VStack alignment="leading" spacing={4}>
          <Text>{title}</Text>
          <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>{detail}</Text>
        </VStack>
        <Spacer />
        {trailing}
      </HStack>
      {progress !== undefined ? (
        <ProgressView
          value={progress ?? undefined}
          modifiers={[progressViewStyle('linear'), frame({ maxWidth: Infinity })]}
        />
      ) : null}
    </VStack>
  );
}

function recognitionTitle(model: VoiceModel): string {
  return `${voiceModelName(model)} recognition`;
}

/** A recognition model that isn't on the phone yet, offered beside the picker it would join. */
function RecognitionOffer({
  model,
  progress,
  onDownload,
  onCancel,
}: {
  model: VoiceModel;
  progress?: number;
  onDownload: () => void;
  onCancel?: () => void;
}) {
  const preparing = useCompilePhase(progress);
  if (progress === undefined) {
    return (
      <StatusRow
        title={recognitionTitle(model)}
        detail={`${voiceModelSize(model)} download`}
        trailing={
          <Button
            label="Download"
            onPress={onDownload}
            modifiers={[
              buttonStyle('borderless'),
              accessibilityLabel(`Download ${recognitionTitle(model)}`),
            ]}
          />
        }
      />
    );
  }
  return (
    <StatusRow
      title={recognitionTitle(model)}
      detail={
        preparing ? 'Preparing on this iPhone…' : `Downloading · ${Math.round(progress * 100)}%`
      }
      trailing={
        onCancel ? (
          <Button label="Cancel" onPress={onCancel} modifiers={[buttonStyle('borderless')]} />
        ) : undefined
      }
      progress={preparing ? null : progress}
    />
  );
}

/** A downloaded file, named for what it is used for. Swipe to remove. */
function StoredRow({
  title,
  detail,
  removing,
  onRemove,
}: {
  title: string;
  detail: string;
  removing: boolean;
  onRemove: () => void;
}) {
  return (
    <SwipeActions>
      <StatusRow
        title={title}
        detail={removing ? 'Removing…' : detail}
        trailing={removing ? <ProgressView /> : undefined}
      />
      <SwipeActions.Actions edge="trailing" allowsFullSwipe={false}>
        <Button label="Remove" systemImage="trash" role="destructive" onPress={onRemove} />
      </SwipeActions.Actions>
    </SwipeActions>
  );
}

/**
 * Each download is offered in the section it unlocks. The Storage section only lists what is
 * already on the phone.
 */
export function VoiceSettingsSection({ accent }: { accent: string }) {
  const voiceMode = useEnvStore((s) => s.voiceMode);
  const setVoiceMode = useEnvStore((s) => s.setVoiceMode);
  const trial = useEnvStore((s) => s.autoHandoffTrial);
  const setTrial = useEnvStore((s) => s.setAutoHandoffTrial);
  const speechRate = useEnvStore((s) => s.speechRate);
  const setSpeechRate = useEnvStore((s) => s.setSpeechRate);
  const kokoroEnabled = useEnvStore((s) => s.kokoroEnabled);
  const setKokoroEnabled = useEnvStore((s) => s.setKokoroEnabled);
  const kokoroVoice = useEnvStore((s) => s.kokoroVoice);
  const setKokoroVoice = useEnvStore((s) => s.setKokoroVoice);
  const kokoro = useKokoroStatus();
  const preview = useVoicePreview();
  const { catalog, installed, progress, selected, select, download, cancel, canCancel, remove } =
    useVoiceModels();
  const [removingId, setRemovingId] = React.useState<string | null>(null);
  const [voiceBusy, setVoiceBusy] = React.useState(false);
  const removeRecognition = (model: VoiceModel) => {
    const inUse = useEnvStore.getState().sttModelId === model.id;
    Alert.alert(
      `Remove ${recognitionTitle(model)}?`,
      inUse
        ? 'Dictation will switch to Apple’s built-in recognition. You can download this again anytime.'
        : 'You can download this again anytime. Your voice selection and conversations stay as they are.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove download',
          style: 'destructive',
          onPress: () => {
            setRemovingId(model.id);
            void remove(model.id)
              .catch(() => Alert.alert('Couldn’t remove the download', 'Please try again.'))
              .finally(() => setRemovingId(null));
          },
        },
      ]
    );
  };

  const clearVoice = async (restart = false) => {
    setVoiceBusy(true);
    try {
      await stopAloud();
      setKokoroEnabled(false);
      await deleteKokoroModel();
      if (restart) setKokoroEnabled(true);
    } catch {
      setKokoroEnabled(true);
      Alert.alert('Couldn’t remove the download', 'Please try again.');
    } finally {
      setVoiceBusy(false);
    }
  };
  const removeVoice = () =>
    Alert.alert(
      'Remove the natural voice?',
      'Replies will stay as text until you download it again. Your conversations won’t be deleted.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove download', style: 'destructive', onPress: () => void clearVoice() },
      ]
    );
  const ready = kokoroEnabled && kokoro.isReady && !voiceBusy;
  const availableModels = catalog.filter((model) => installed.has(model.id));
  const offeredModels = catalog.filter((model) => !installed.has(model.id));
  const voiceStored = voiceBusy || (kokoroEnabled && (kokoro.isReady || kokoro.error !== null));

  return (
    <>
      <Section title="Lucid button" footer={<Text>Start with Quick actions, then continue on your computer when more thinking is needed. Long-press for Chat. Turn this off to return to manual mode selection.</Text>}>
        <Toggle label="Automatic handoff trial" isOn={trial} onIsOnChange={setTrial} />
      </Section>
      <Section
        title="Dictation"
        footer={<Text>{TALK_FOOTER} Recognition stays on your iPhone.</Text>}>
        <Toggle label="Microphone in chat" isOn={voiceMode} onIsOnChange={setVoiceMode} />
        <Picker
          label="Recognition"
          selection={selected && installed.has(selected) ? selected : 'built-in'}
          onSelectionChange={(id: string) => select(id === 'built-in' ? null : id)}
          modifiers={[pickerStyle('menu'), disabled(removingId !== null)]}>
          <Text modifiers={[tag('built-in')]}>Apple · Built-in</Text>
          {availableModels.map((model) => (
            <Text key={model.id} modifiers={[tag(model.id)]}>
              {voiceModelName(model)}
            </Text>
          ))}
        </Picker>
        {offeredModels.map((model) => (
          <RecognitionOffer
            key={model.id}
            model={model}
            progress={progress[model.id]}
            onDownload={() => download(model)}
            onCancel={canCancel(model.id) ? () => cancel(model.id) : undefined}
          />
        ))}
      </Section>

      <Section title="Spoken replies" footer={<Text>{SPOKEN_REPLIES_FOOTER}</Text>}>
        {voiceBusy ? (
          <StatusRow title="Natural voice" detail="Removing…" trailing={<ProgressView />} />
        ) : kokoroEnabled ? (
          <>
            <Picker
              label="Voice"
              selection={kokoroVoice}
              onSelectionChange={(value: string) => {
                preview.stop();
                setKokoroVoice(value);
              }}
              modifiers={[pickerStyle('menu'), disabled(!ready)]}>
              {KOKORO_VOICES.map((voice) => (
                <Text key={voice.id} modifiers={[tag(voice.id)]}>
                  {voice.label}
                </Text>
              ))}
            </Picker>
            <Picker
              label="Speaking speed"
              selection={rateTag(speechRate)}
              onSelectionChange={(value: string) => {
                preview.stop();
                setSpeechRate(rateValue(value));
              }}
              modifiers={[pickerStyle('menu')]}>
              <Text modifiers={[tag('slow')]}>Slow</Text>
              <Text modifiers={[tag('normal')]}>Normal</Text>
              <Text modifiers={[tag('fast')]}>Fast</Text>
            </Picker>
            <Button
              onPress={() => void preview.toggle()}
              modifiers={[buttonStyle('plain'), disabled(!ready)]}>
              <HStack
                spacing={10}
                modifiers={[padding({ vertical: 4 }), contentShape(shapes.rectangle())]}>
                <Text>{preview.playing ? 'Stop preview' : 'Preview voice'}</Text>
                <Spacer />
                <Image
                  systemName={preview.playing ? 'stop.circle.fill' : 'play.circle.fill'}
                  size={24}
                  color={ready ? accent : MUTED}
                />
              </HStack>
            </Button>
            {/* Last in the section so it can come and go (a voice change reloads the model)
                without moving the picker the user just touched. */}
            {!ready ? (
              <StatusRow
                title="Natural voice"
                detail={kokoroDetail(kokoroEnabled, kokoro)}
                trailing={
                  kokoro.error && kokoro.available ? (
                    <Button
                      label="Try again"
                      onPress={() => void clearVoice(true)}
                      modifiers={[buttonStyle('borderless')]}
                    />
                  ) : undefined
                }
                progress={
                  kokoro.error
                    ? undefined
                    : kokoro.downloadProgress > 0 && kokoro.downloadProgress < 1
                      ? kokoro.downloadProgress
                      : null
                }
              />
            ) : null}
          </>
        ) : (
          <StatusRow
            title="Natural voice"
            detail="Lucid reads replies aloud · ~300 MB download"
            trailing={
              <Button
                label="Download"
                onPress={() => setKokoroEnabled(true)}
                modifiers={[
                  buttonStyle('borderless'),
                  accessibilityLabel('Download natural voice'),
                ]}
              />
            }
          />
        )}
      </Section>

      {availableModels.length > 0 || voiceStored ? (
        <Section
          title="Storage"
          footer={
            <Text>Swipe left on a download to remove it. Your conversations stay as they are.</Text>
          }>
          {availableModels.map((model) => (
            <StoredRow
              key={model.id}
              title={recognitionTitle(model)}
              detail={`Used for dictation · ${voiceModelSize(model)}`}
              removing={removingId === model.id}
              onRemove={() => removeRecognition(model)}
            />
          ))}
          {voiceStored ? (
            <StoredRow
              title="Natural voice"
              detail="Used for spoken replies · ~300 MB"
              removing={voiceBusy}
              onRemove={removeVoice}
            />
          ) : null}
        </Section>
      ) : null}
    </>
  );
}
