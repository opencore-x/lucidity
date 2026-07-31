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
  buttonStyle,
  progressViewStyle,
} from '@/lib/ui/modifiers';
import { useEnvStore } from '@/stores/envStore';
import { useVoiceModels } from '@/hooks/useVoiceModels';
import { useKokoroStatus, type KokoroStatus } from '@/lib/voice/tts/kokoroBridge';
import { deleteKokoroModel } from '@/lib/voice/tts/kokoroModel';
import { speakAloud } from '@/lib/voice/tts/speaker';
import type { VoiceModel } from '@/lib/voice/types';

const MUTED = '#8E8E93';
const RED = '#FF3B30';

/** Encoder + decoder + vocab, rounded down. Only used to give the percentage a denominator. */
const TOTAL_MB = 580;

/**
 * Whether the fetch has finished and CoreML is now compiling.
 *
 * There is no callback for this: FluidAudio reports bytes while downloading and goes silent for
 * the compile and warm-up that follow, which on a 580 MB model is a long, completely still bar —
 * indistinguishable from a hang, and the reason the first device test read as "stuck at 15%".
 * The Parakeet spike drew the same line by timestamping the last progress callback
 * (`SpikeViewModel.lastDownloadFinishedAt`); this is that heuristic, in React.
 *
 * A cached model fires no callbacks at all, so this correctly shows "Preparing…" for the whole
 * load rather than a bar pinned at zero.
 */
function useCompilePhase(progress: number | undefined): boolean {
  // Records the progress value we last went quiet at, rather than a boolean. Deriving the flag by
  // comparing against the current value means state is only ever set from the timer — setting it
  // synchronously in the effect body instead would cascade renders on every progress tick.
  const [quietAt, setQuietAt] = React.useState<number | null>(null);
  React.useEffect(() => {
    if (progress === undefined) return;
    const timer = setTimeout(() => setQuietAt(progress), 1500);
    return () => clearTimeout(timer);
  }, [progress]);
  return progress !== undefined && quietAt === progress;
}

const TALK_FOOTER =
  'Dictate instead of typing: tap the mic, speak, then tap again when you’re done and it sends.';
const RECOGNITION_FOOTER =
  'Runs entirely on-device. Apple is instant but fumbles technical terms — download a Whisper model for far better accuracy.';
const LUCID_VOICE_FOOTER =
  'Lucid speaks replies with Kokoro, a natural on-device voice — download the ~300 MB model once and it’s free and offline forever. Also used by “Speak” when you long-press a reply. Until it’s downloaded, replies are shown as text.';

const PREVIEW_LINE = "Hi, I'm Lucid. This is how I sound.";

// A compact set of Kokoro's American-English voices (the registry ships more).
const KOKORO_VOICES = [
  { id: 'heart', label: 'Heart' },
  { id: 'river', label: 'River' },
  { id: 'adam', label: 'Adam' },
  { id: 'michael', label: 'Michael' },
];

function kokoroDetail(enabled: boolean, s: KokoroStatus): string {
  if (!enabled) return 'Natural on-device voice · ~300 MB';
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
  // `plain` so the row title stays primary-colored; a default Button would tint the
  // whole label with the accent (why unselected engines read as blue links).
  return onSelect ? (
    <Button onPress={onSelect} modifiers={[buttonStyle('plain')]}>
      {body}
    </Button>
  ) : (
    body
  );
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
  const compiling = useCompilePhase(progress);
  const detail = installed
    ? 'Downloaded · on-device'
    : compiling
      ? 'Preparing for this device…'
      : downloading
        ? `Downloading… ${Math.round((progress ?? 0) * 100)}% of ${TOTAL_MB} MB`
        : 'Not downloaded';

  const trailing = downloading ? (
    <HStack spacing={8}>
      {/* Determinate while bytes are arriving, indeterminate once they stop — a bar frozen at
          15% for the length of a CoreML compile is what made this read as a hang. */}
      <ProgressView
        value={compiling ? undefined : progress}
        modifiers={[progressViewStyle('linear'), frame({ width: 90 })]}
      />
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
 * Voice settings, split by direction (#295):
 *  - "Talk to Lucid" (input): the mic toggle, and — once the mic is on — the on-device recognition
 *    engine (Apple default + downloadable Whisper models).
 *  - "Lucid's voice" (output): the on-device Kokoro reply voice (download/remove), and — once
 *    enabled — the voice picker (with a preview) and speaking speed.
 * Rendered as Sections inside the Settings `List`.
 */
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
  const { catalog, installed, progress, selected, select, download, cancel, remove } =
    useVoiceModels();

  // Trailing control for the single Kokoro row: Download → (progress + Cancel) → Remove.
  const kokoroTrailing = !kokoroEnabled ? (
    <Button onPress={() => setKokoroEnabled(true)}>
      <Text modifiers={[foregroundStyle(accent), font({ size: 14 })]}>Download</Text>
    </Button>
  ) : kokoro.isReady ? (
    <Button
      onPress={() => {
        setKokoroEnabled(false); // unmount/free the engine…
        void deleteKokoroModel(); // …and reclaim the ~300 MB on disk
      }}>
      <Image systemName="trash" size={16} color={RED} />
    </Button>
  ) : kokoro.error ? (
    <Button
      onPress={() => {
        setKokoroEnabled(false);
        void deleteKokoroModel(); // clear any partially-written files after a failed load
      }}>
      <Text modifiers={[foregroundStyle(RED), font({ size: 14 })]}>Remove</Text>
    </Button>
  ) : (
    <HStack spacing={8}>
      <ProgressView />
      <Button onPress={() => setKokoroEnabled(false)}>
        <Text modifiers={[foregroundStyle(RED), font({ size: 14 })]}>Cancel</Text>
      </Button>
    </HStack>
  );

  return (
    <>
      <Section title="Talk to Lucid" footer={<Text>{TALK_FOOTER}</Text>}>
        <HStack>
          <Text>Show mic in chat</Text>
          <Spacer />
          <Toggle isOn={voiceMode} onIsOnChange={setVoiceMode} modifiers={[labelsHidden()]} />
        </HStack>
      </Section>

      {/* Recognition is its own section (a real header) rather than a muted label wedged
          between the toggle and the first engine — that read as an orphaned list row. */}
      {voiceMode && (
        <Section title="Recognition" footer={<Text>{RECOGNITION_FOOTER}</Text>}>
          <EngineRow
            label="Apple (on-device)"
            detail="Free · built in · instant"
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
      )}

      <Section title="Lucid's Voice" footer={<Text>{LUCID_VOICE_FOOTER}</Text>}>
        {/* No leading icon, so the title lines up flush-left with the Voice / Speed rows
            below it instead of sitting indented behind a speaker glyph. */}
        <HStack>
          <VStack alignment="leading" spacing={1}>
            <Text>Kokoro voice (on-device)</Text>
            <Text modifiers={[foregroundStyle(MUTED), font({ size: 12 })]}>
              {kokoroDetail(kokoroEnabled, kokoro)}
            </Text>
          </VStack>
          <Spacer />
          {kokoroTrailing}
        </HStack>
        {kokoroEnabled && (
          <>
            <HStack>
              <Text>Voice</Text>
              <Spacer />
              {/* Preview + picker as one tight trailing cluster so the play button hugs the
                  picker instead of floating in the middle of the row. */}
              <HStack spacing={12}>
                {kokoro.isReady && (
                  <Button onPress={() => void speakAloud(PREVIEW_LINE)}>
                    <Image systemName="play.circle.fill" size={22} color={accent} />
                  </Button>
                )}
                <Picker
                  selection={kokoroVoice}
                  onSelectionChange={(v) => setKokoroVoice(v)}
                  modifiers={[pickerStyle('menu')]}>
                  {KOKORO_VOICES.map((v) => (
                    <Text key={v.id} modifiers={[tag(v.id)]}>
                      {v.label}
                    </Text>
                  ))}
                </Picker>
              </HStack>
            </HStack>
            <HStack>
              <Text>Speed</Text>
              <Spacer />
              <Picker
                selection={rateTag(speechRate)}
                onSelectionChange={(v) => setSpeechRate(rateValue(v))}
                modifiers={[pickerStyle('segmented'), frame({ width: 200 })]}>
                <Text modifiers={[tag('slow')]}>Slow</Text>
                <Text modifiers={[tag('normal')]}>Normal</Text>
                <Text modifiers={[tag('fast')]}>Fast</Text>
              </Picker>
            </HStack>
          </>
        )}
      </Section>
    </>
  );
}
