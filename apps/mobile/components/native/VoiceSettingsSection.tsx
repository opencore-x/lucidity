import * as React from 'react';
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
} from '@expo/ui/swift-ui/modifiers';
import { useEnvStore } from '@/stores/envStore';
import { useVoiceModels } from '@/hooks/useVoiceModels';
import { useKokoroStatus, type KokoroStatus } from '@/lib/voice/tts/kokoroBridge';
import type { VoiceModel } from '@/lib/voice/types';

const MUTED = '#8E8E93';
const RED = '#FF3B30';

const VOICE_FOOTER =
  'Shows a mic in the Ask Lucid composer. Talk and Lucid speaks its reply; type and it stays silent. Speech recognition runs on-device; replies use the free device voice.';
const REPLY_VOICE_FOOTER =
  'The device voice is free and instant. Kokoro is a far more natural voice that runs fully on-device — it downloads a ~300 MB model once, then costs nothing and works offline. While it downloads, replies use the device voice.';
const MODEL_FOOTER =
  "Apple's on-device recognizer is free and instant but fumbles technical terms. Download a Whisper model for far better accuracy — it stays fully on-device, and you can delete it anytime to reclaim the space. (On-device Whisper activates in an upcoming update.)";

// A compact set of Kokoro's American-English voices (the registry ships more).
const KOKORO_VOICES = [
  { id: 'heart', label: 'Heart' },
  { id: 'river', label: 'River' },
  { id: 'adam', label: 'Adam' },
  { id: 'michael', label: 'Michael' },
];

function kokoroDetail(selected: boolean, s: KokoroStatus): string {
  if (!selected) return 'Natural · free · ~300 MB';
  if (s.error) return s.error;
  if (s.isReady) return 'On-device · ready';
  if (s.available) return `Downloading model… ${Math.round(s.downloadProgress * 100)}%`;
  return 'Preparing…';
}

function rateTag(r: number): string {
  return r <= 0.4 ? 'slow' : r >= 0.6 ? 'fast' : 'normal';
}
function rateValue(t: string): number {
  return t === 'slow' ? 0.4 : t === 'fast' ? 0.6 : 0.5;
}

/** A selectable engine row: radio dot + label + detail. */
function EngineRow({
  label,
  detail,
  selected,
  onSelect,
  accent,
  trailing,
  leading,
}: {
  label: string;
  detail: string;
  selected: boolean;
  onSelect?: () => void;
  accent: string;
  trailing?: React.ReactNode;
  leading?: React.ReactNode;
}) {
  const body = (
    <HStack spacing={10}>
      {leading ?? (
        <Image
          systemName={selected ? 'checkmark.circle.fill' : 'circle'}
          size={18}
          color={selected ? accent : MUTED}
        />
      )}
      <VStack alignment="leading" spacing={1}>
        <Text>{label}</Text>
        <Text modifiers={[foregroundStyle(MUTED), font({ size: 12 })]}>{detail}</Text>
      </VStack>
      <Spacer />
      {trailing}
    </HStack>
  );
  return onSelect ? <Button onPress={onSelect}>{body}</Button> : body;
}

function WhisperModelRow({
  model,
  installed,
  progress,
  selected,
  onSelect,
  onDownload,
  onCancel,
  onRemove,
  accent,
}: {
  model: VoiceModel;
  installed: boolean;
  progress: number | undefined;
  selected: boolean;
  onSelect: () => void;
  onDownload: () => void;
  onCancel: () => void;
  onRemove: () => void;
  accent: string;
}) {
  const downloading = progress !== undefined;
  const detail = installed
    ? 'Downloaded · on-device'
    : downloading
      ? `Downloading… ${Math.round((progress ?? 0) * 100)}%`
      : 'Not downloaded';

  const trailing = downloading ? (
    <HStack spacing={8}>
      <ProgressView />
      <Button onPress={onCancel}>
        <Text modifiers={[foregroundStyle(RED), font({ size: 14 })]}>Cancel</Text>
      </Button>
    </HStack>
  ) : installed ? (
    <Button onPress={onRemove}>
      <Image systemName="trash" size={16} color={RED} />
    </Button>
  ) : (
    <Button onPress={onDownload}>
      <Text modifiers={[foregroundStyle(accent), font({ size: 14 })]}>Download</Text>
    </Button>
  );

  return (
    <EngineRow
      label={model.label}
      detail={detail}
      selected={installed && selected}
      onSelect={installed ? onSelect : undefined}
      accent={accent}
      trailing={trailing}
      // Not-yet-downloaded models show a download glyph rather than a selectable radio.
      leading={
        installed ? undefined : <Image systemName="arrow.down.circle" size={18} color={MUTED} />
      }
    />
  );
}

/**
 * Voice settings (#295): the master voice-mode toggle, speaking speed, and the STT model
 * picker (Apple default + downloadable Whisper models with progress / delete). Rendered as
 * Sections inside the Settings `List`.
 */
export function VoiceSettingsSection({ accent }: { accent: string }) {
  const voiceMode = useEnvStore((s) => s.voiceMode);
  const setVoiceMode = useEnvStore((s) => s.setVoiceMode);
  const speechRate = useEnvStore((s) => s.speechRate);
  const setSpeechRate = useEnvStore((s) => s.setSpeechRate);
  const ttsProvider = useEnvStore((s) => s.ttsProvider);
  const setTtsProvider = useEnvStore((s) => s.setTtsProvider);
  const kokoroVoice = useEnvStore((s) => s.kokoroVoice);
  const setKokoroVoice = useEnvStore((s) => s.setKokoroVoice);
  const kokoro = useKokoroStatus();
  const kokoroSelected = ttsProvider === 'kokoro';
  const { catalog, installed, progress, selected, select, download, cancel, remove } =
    useVoiceModels();

  return (
    <>
      <Section title="Voice" footer={<Text>{VOICE_FOOTER}</Text>}>
        <HStack>
          <Text>Show mic in chat</Text>
          <Spacer />
          <Toggle isOn={voiceMode} onIsOnChange={setVoiceMode} modifiers={[labelsHidden()]} />
        </HStack>
        <HStack>
          <Text>Speaking speed</Text>
          <Spacer />
          <Picker
            selection={rateTag(speechRate)}
            onSelectionChange={(v) => setSpeechRate(rateValue(v))}
            modifiers={[pickerStyle('segmented'), frame({ width: 190 })]}>
            <Text modifiers={[tag('slow')]}>Slow</Text>
            <Text modifiers={[tag('normal')]}>Normal</Text>
            <Text modifiers={[tag('fast')]}>Fast</Text>
          </Picker>
        </HStack>
      </Section>

      <Section title="Reply voice" footer={<Text>{REPLY_VOICE_FOOTER}</Text>}>
        <EngineRow
          label="Device voice"
          detail="Free · built in · instant"
          selected={!kokoroSelected}
          onSelect={() => setTtsProvider('device')}
          accent={accent}
        />
        <EngineRow
          label="Kokoro (on-device)"
          detail={kokoroDetail(kokoroSelected, kokoro)}
          selected={kokoroSelected}
          onSelect={() => setTtsProvider('kokoro')}
          accent={accent}
          trailing={
            kokoroSelected && kokoro.available && !kokoro.isReady && !kokoro.error ? (
              <ProgressView />
            ) : undefined
          }
        />
        {kokoroSelected && (
          <HStack>
            <Text>Voice</Text>
            <Spacer />
            <Picker
              selection={kokoroVoice}
              onSelectionChange={(v) => setKokoroVoice(v)}
              modifiers={[pickerStyle('menu'), frame({ width: 160 })]}>
              {KOKORO_VOICES.map((v) => (
                <Text key={v.id} modifiers={[tag(v.id)]}>
                  {v.label}
                </Text>
              ))}
            </Picker>
          </HStack>
        )}
      </Section>

      <Section title="Speech recognition model" footer={<Text>{MODEL_FOOTER}</Text>}>
        <EngineRow
          label="Apple (on-device)"
          detail="Free · built in"
          selected={selected === null}
          onSelect={() => select(null)}
          accent={accent}
        />
        {catalog.map((m) => (
          <WhisperModelRow
            key={m.id}
            model={m}
            installed={installed.has(m.id)}
            progress={progress[m.id]}
            selected={selected === m.id}
            onSelect={() => select(m.id)}
            onDownload={() => download(m)}
            onCancel={() => cancel(m.id)}
            onRemove={() => remove(m.id)}
            accent={accent}
          />
        ))}
      </Section>
    </>
  );
}
