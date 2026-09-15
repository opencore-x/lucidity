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
} from '@expo/ui/swift-ui';
import {
  labelsHidden,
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
  TALK_FOOTER,
} from './voiceSettings';

const MUTED = '#8E8E93';

/** Download rows contain one action and are never selection targets. */
function RecognitionDownload({
  model,
  installed,
  selected,
  progress,
  removing,
  onDownload,
  onCancel,
  onRemove,
}: {
  model: VoiceModel;
  installed: boolean;
  selected: boolean;
  progress?: number;
  removing: boolean;
  onDownload: () => void;
  onCancel?: () => void;
  onRemove: () => void;
}) {
  const preparing = useCompilePhase(progress);
  const downloading = progress !== undefined;
  const status = removing
    ? 'Removing…'
    : installed
      ? selected
        ? 'In use'
        : 'Ready to use'
      : downloading
        ? preparing
          ? 'Preparing on this iPhone…'
          : `Downloading · ${Math.round(progress * 100)}%`
        : 'Not downloaded';
  return (
    <VStack alignment="leading" spacing={10} modifiers={[padding({ vertical: 4 })]}>
      <HStack spacing={16}>
        <VStack alignment="leading" spacing={4}>
          <Text>{voiceModelName(model)}</Text>
          <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
            {voiceModelSize(model)} download · {status}
          </Text>
        </VStack>
        <Spacer />
        {removing ? (
          <ProgressView />
        ) : installed ? (
          <Button
            label="Remove…"
            role="destructive"
            onPress={onRemove}
            modifiers={[
              buttonStyle('borderless'),
              accessibilityLabel(`Remove ${voiceModelName(model)} download`),
            ]}
          />
        ) : downloading ? (
          onCancel ? (
            <Button label="Cancel" onPress={onCancel} modifiers={[buttonStyle('borderless')]} />
          ) : null
        ) : (
          <Button
            label="Download"
            onPress={onDownload}
            modifiers={[
              buttonStyle('borderless'),
              accessibilityLabel(`Download ${voiceModelName(model)}`),
            ]}
          />
        )}
      </HStack>
      {downloading ? (
        <ProgressView
          value={preparing ? undefined : progress}
          modifiers={[progressViewStyle('linear'), frame({ maxWidth: Infinity })]}
        />
      ) : null}
    </VStack>
  );
}

/** Everyday voice choices come first; download management has its own section. */
export function VoiceSettingsSection({ accent }: { accent: string }) {
  const voiceMode = useEnvStore((s) => s.voiceMode);
  const setVoiceMode = useEnvStore((s) => s.setVoiceMode);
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
      `Remove ${voiceModelName(model)}?`,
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

  return (
    <>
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
      </Section>

      <Section
        title="Spoken replies"
        footer={
          <Text>
            {ready
              ? 'Used for voice conversations and Speak in a reply’s menu.'
              : 'Download the natural voice below to hear Lucid’s replies.'}
          </Text>
        }>
        {kokoroEnabled ? (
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
            <Button
              onPress={() => void preview.toggle()}
              modifiers={[buttonStyle('plain'), disabled(!ready)]}>
              <HStack spacing={10} modifiers={[padding({ vertical: 4 })]}>
                <Image
                  systemName={preview.playing ? 'stop.circle.fill' : 'play.circle.fill'}
                  size={24}
                  color={ready ? accent : MUTED}
                />
                <Text>{preview.playing ? 'Stop preview' : 'Preview voice'}</Text>
                <Spacer />
                {!ready ? (
                  <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                    {kokoro.error ? 'Unavailable' : 'Preparing…'}
                  </Text>
                ) : null}
              </HStack>
            </Button>
            <VStack alignment="leading" spacing={10} modifiers={[padding({ vertical: 4 })]}>
              <Text>Speaking speed</Text>
              <Picker
                label="Speaking speed"
                selection={rateTag(speechRate)}
                onSelectionChange={(value: string) => {
                  preview.stop();
                  setSpeechRate(rateValue(value));
                }}
                modifiers={[
                  pickerStyle('segmented'),
                  labelsHidden(),
                  frame({ maxWidth: Infinity }),
                ]}>
                <Text modifiers={[tag('slow')]}>Slow</Text>
                <Text modifiers={[tag('normal')]}>Normal</Text>
                <Text modifiers={[tag('fast')]}>Fast</Text>
              </Picker>
            </VStack>
          </>
        ) : (
          <VStack alignment="leading" spacing={4} modifiers={[padding({ vertical: 4 })]}>
            <Text>Replies are text only</Text>
            <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
              Add a natural voice with a one-time download.
            </Text>
          </VStack>
        )}
      </Section>

      <Section
        title="Downloads"
        footer={
          <Text>
            Choose downloaded recognition above. Removing a download frees space without deleting
            conversations.
          </Text>
        }>
        {catalog.map((model) => (
          <RecognitionDownload
            key={model.id}
            model={model}
            installed={installed.has(model.id)}
            selected={selected === model.id}
            progress={progress[model.id]}
            removing={removingId === model.id}
            onDownload={() => download(model)}
            onCancel={canCancel(model.id) ? () => cancel(model.id) : undefined}
            onRemove={() => removeRecognition(model)}
          />
        ))}
        <VStack alignment="leading" spacing={10} modifiers={[padding({ vertical: 4 })]}>
          <HStack spacing={16}>
            <VStack alignment="leading" spacing={4}>
              <Text>Natural voice</Text>
              <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                ~300 MB download · {voiceBusy ? 'Removing…' : kokoroDetail(kokoroEnabled, kokoro)}
              </Text>
            </VStack>
            <Spacer />
            {voiceBusy ? (
              <ProgressView />
            ) : !kokoroEnabled ? (
              <Button
                label="Download"
                onPress={() => setKokoroEnabled(true)}
                modifiers={[buttonStyle('borderless')]}
              />
            ) : kokoro.isReady || kokoro.error ? (
              <Button
                label="Remove…"
                role="destructive"
                onPress={removeVoice}
                modifiers={[buttonStyle('borderless')]}
              />
            ) : (
              <ProgressView />
            )}
          </HStack>
          {kokoroEnabled && kokoro.error && kokoro.available && !voiceBusy ? (
            <Button
              label="Try download again"
              onPress={() => void clearVoice(true)}
              modifiers={[buttonStyle('borderless')]}
            />
          ) : null}
          {kokoroEnabled && !kokoro.isReady && !kokoro.error && !voiceBusy ? (
            <ProgressView
              value={
                kokoro.downloadProgress > 0 && kokoro.downloadProgress < 1
                  ? kokoro.downloadProgress
                  : undefined
              }
              modifiers={[progressViewStyle('linear'), frame({ maxWidth: Infinity })]}
            />
          ) : null}
        </VStack>
      </Section>
    </>
  );
}
