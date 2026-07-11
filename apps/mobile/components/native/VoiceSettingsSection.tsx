import * as React from 'react';
import { Section, Text, Toggle, Picker, HStack, VStack, Spacer, Button, Image, ProgressView } from '@expo/ui/swift-ui';
import { labelsHidden, pickerStyle, tag, foregroundStyle, font, frame } from '@expo/ui/swift-ui/modifiers';
import { useEnvStore } from '@/stores/envStore';
import { useVoiceModels } from '@/hooks/useVoiceModels';
import type { VoiceModel } from '@/lib/voice/types';

const MUTED = '#8E8E93';
const RED = '#FF3B30';

const VOICE_FOOTER =
  'Talk to Lucid and hear replies read aloud. Toggle it here or from the waveform button on the Ask screen. Speech recognition runs on-device; replies use the free device voice.';
const MODEL_FOOTER =
  "Apple's on-device recognizer is free and instant but fumbles technical terms. Download a Whisper model for far better accuracy — it stays fully on-device, and you can delete it anytime to reclaim the space. (On-device Whisper activates in an upcoming update.)";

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
  const { catalog, installed, progress, selected, select, download, cancel, remove } = useVoiceModels();

  return (
    <>
      <Section title="Voice" footer={<Text>{VOICE_FOOTER}</Text>}>
        <HStack>
          <Text>Voice mode</Text>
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
