import * as React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { MenuView, type MenuAction } from '@expo/ui/community/menu';

import { SfIcon } from '@/lib/icons/sfToLucide';
import { ANDROID_ACCENT, SURFACES } from '@/lib/androidTheme';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useEnvStore } from '@/stores/envStore';
import { useVoiceModels } from '@/hooks/useVoiceModels';
import { useKokoroStatus } from '@/lib/voice/tts/kokoroBridge';
import { deleteKokoroModel } from '@/lib/voice/tts/kokoroModel';
import { speakAloud } from '@/lib/voice/tts/speaker';
import type { VoiceModel } from '@/lib/voice/types';
// Copy, catalogue and derivations are shared with the iOS file — see voiceSettings.ts.
import {
  kokoroDetail,
  rateTag,
  rateValue,
  useCompilePhase,
  KOKORO_VOICES,
  LUCID_VOICE_FOOTER,
  PREVIEW_LINE,
  RECOGNITION_FOOTER,
  TALK_FOOTER,
  TOTAL_MB,
} from './voiceSettings';

/**
 * Android twin of the Voice settings sections.
 *
 * Every control on iOS is here, in the same order, doing the same thing. Two of them are inert
 * for now and that is deliberate: Android has no speech engine wired up yet, so the recognition
 * picker chooses between engines that will not run and the Kokoro rows drive a TTS bridge that
 * is iOS-only. They stay because the settings they write are real and persisted, and because a
 * screen that quietly loses half its rows on one platform is how the two drift apart.
 *
 * What changed, and why:
 *
 * - The sections are drawn here rather than handed to `Section` from the shim. The shim's row box
 *   is one size for every row, and these rows are two-line labels with a trailing control, a
 *   progress bar or a dropdown. The geometry below is deliberately the shim's (16pt gutters, a
 *   16pt-radius tonal card, hairline separators inset 16pt) so this screen does not jump against
 *   the settings screens that are still shim-drawn.
 * - The `accent` prop is not read. It arrives as iOS system blue; Android's palette is seeded
 *   from black and has no hue in it, so the accent has to come from `ANDROID_ACCENT`. The prop
 *   stays in the signature so both platforms take the same props.
 * - The radio dot is drawn from two Views rather than an SF Symbol. The iOS file picks between
 *   `checkmark.circle.fill` and `circle`, and `circle` has no entry in `sfToLucide` — a ring and
 *   a filled ring is what a Material radio is anyway, and it needs no glyph.
 * - The voice picker is a Material dropdown (`@expo/ui/community/menu`, which really is
 *   cross-platform) instead of SwiftUI's menu-style `Picker`, and the speed picker is a set of
 *   Material segmented buttons.
 */

/** Material's error role. `#FF3B30` is iOS red and reads wrong against a tonal surface. */
const ERROR = { dark: '#F2B8B5', light: '#B3261E' } as const;

type Scheme = 'dark' | 'light';

/** A grouped settings section: subheader, tonal card of rows, footer. Geometry matched to the
 *  shim's `Section` so twinned and untwinned settings screens line up. */
function Group({
  title,
  footer,
  scheme,
  children,
}: {
  title: string;
  footer: string;
  scheme: Scheme;
  children: React.ReactNode;
}) {
  const s = SURFACES[scheme];
  const rows = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={styles.group}>
      <Text style={[styles.groupTitle, { color: s.muted }]}>{title}</Text>
      <View style={[styles.card, { backgroundColor: s.card }]}>
        {rows.map((row, i) => (
          <View key={i}>
            {i > 0 ? <View style={[styles.separator, { backgroundColor: s.separator }]} /> : null}
            {row}
          </View>
        ))}
      </View>
      <Text style={[styles.groupFooter, { color: s.muted }]}>{footer}</Text>
    </View>
  );
}

/** One row of a card. Pressable (with a ripple) only when it has somewhere to go. */
function Row({
  onPress,
  style,
  children,
}: {
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  if (!onPress) return <View style={[styles.row, style]}>{children}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      android_ripple={{ color: '#8E8E9333' }}
      style={[styles.row, style]}>
      {children}
    </Pressable>
  );
}

/** A Material radio: a 2pt ring, filled with a dot when live. */
function Radio({ on, scheme }: { on: boolean; scheme: Scheme }) {
  const color = on ? ANDROID_ACCENT[scheme] : SURFACES[scheme].outline;
  return (
    <View style={[styles.radio, { borderColor: color }]}>
      {on ? <View style={[styles.radioDot, { backgroundColor: color }]} /> : null}
    </View>
  );
}

/** Determinate linear progress. The indeterminate case is an `ActivityIndicator` instead: an
 *  indeterminate Material bar needs a driven animation, and the spinner says the same thing. */
function ProgressBar({ value, scheme }: { value: number; scheme: Scheme }) {
  return (
    <View style={[styles.track, { backgroundColor: SURFACES[scheme].outline }]}>
      <View
        style={[
          styles.trackFill,
          {
            width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%`,
            backgroundColor: ANDROID_ACCENT[scheme],
          },
        ]}
      />
    </View>
  );
}

/** A flat text button, for the Download / Cancel / Remove trailing actions. */
function TextButton({
  label,
  color,
  onPress,
}: {
  label: string;
  color: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      android_ripple={{ color: '#8E8E9333' }}
      hitSlop={8}
      style={styles.textButton}>
      <Text style={[styles.textButtonLabel, { color }]}>{label}</Text>
    </Pressable>
  );
}

/** A round icon button, for the trash and the voice preview. */
function IconButton({
  systemImage,
  label,
  color,
  onPress,
}: {
  systemImage: string;
  label: string;
  color: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      android_ripple={{ color: '#8E8E9333', borderless: true, radius: 20 }}
      hitSlop={8}
      style={styles.iconButton}>
      <SfIcon name={systemImage} size={20} color={color} />
    </Pressable>
  );
}

/** Material 3 segmented buttons. The live segment takes a tonal fill and a tick rather than the
 *  accent, so the label keeps the ordinary foreground colour in both schemes — an accent fill on
 *  a greyscale palette is white or black, and nothing readable sits on both. */
function Segmented({
  options,
  value,
  onChange,
  scheme,
}: {
  options: { id: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
  scheme: Scheme;
}) {
  const s = SURFACES[scheme];
  const selectedBg = scheme === 'dark' ? '#FFFFFF1F' : '#00000014';
  return (
    <View style={[styles.segmented, { borderColor: s.outline }]}>
      {options.map((o, i) => {
        const active = o.id === value;
        return (
          <Pressable
            key={o.id}
            onPress={() => onChange(o.id)}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            android_ripple={{ color: '#8E8E9333' }}
            style={[
              styles.segment,
              i > 0
                ? { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: s.outline }
                : null,
              active ? { backgroundColor: selectedBg } : null,
            ]}>
            {active ? <SfIcon name="checkmark" size={13} color={s.foreground} /> : null}
            <Text style={[styles.segmentLabel, { color: s.foreground }]} numberOfLines={1}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** A selectable engine row: radio + label + detail + whatever trailing control it has. */
function EngineRow({
  label,
  detail,
  selected,
  onSelect,
  scheme,
  trailing,
  leading,
}: {
  label: string;
  detail: string;
  selected: boolean;
  onSelect?: () => void;
  scheme: Scheme;
  trailing?: React.ReactNode;
  leading?: React.ReactNode;
}) {
  const s = SURFACES[scheme];
  return (
    <Row onPress={onSelect}>
      {leading ?? <Radio on={selected} scheme={scheme} />}
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, { color: s.foreground }]}>{label}</Text>
        <Text style={[styles.rowDetail, { color: s.muted }]}>{detail}</Text>
      </View>
      {trailing}
    </Row>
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
  scheme,
}: {
  model: VoiceModel;
  installed: boolean;
  progress: number | undefined;
  selected: boolean;
  onSelect: () => void;
  onDownload: () => void;
  onCancel: () => void;
  onRemove: () => void;
  scheme: Scheme;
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
    <View style={styles.trailing}>
      {/* Determinate while bytes are arriving, a spinner once they stop — a bar frozen at 15%
          for the length of a CoreML compile is what made this read as a hang. */}
      {compiling ? (
        <ActivityIndicator size="small" color={ANDROID_ACCENT[scheme]} />
      ) : (
        <ProgressBar value={progress ?? 0} scheme={scheme} />
      )}
      <TextButton label="Cancel" color={ERROR[scheme]} onPress={onCancel} />
    </View>
  ) : installed ? (
    <IconButton
      systemImage="trash"
      label={`Remove ${model.label}`}
      color={ERROR[scheme]}
      onPress={onRemove}
    />
  ) : (
    <TextButton label="Download" color={ANDROID_ACCENT[scheme]} onPress={onDownload} />
  );

  return (
    <EngineRow
      label={model.label}
      detail={detail}
      selected={installed && selected}
      onSelect={installed ? onSelect : undefined}
      scheme={scheme}
      trailing={trailing}
      // Not-yet-downloaded models show a download glyph rather than a selectable radio.
      leading={
        installed ? undefined : (
          <SfIcon name="arrow.down.circle" size={20} color={SURFACES[scheme].muted} />
        )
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
 * Rendered as sections inside the Settings list.
 */
export function VoiceSettingsSection(_props: { accent: string }) {
  const { colorScheme } = useColorScheme();
  const scheme: Scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const s = SURFACES[scheme];
  const accent = ANDROID_ACCENT[scheme];
  const error = ERROR[scheme];

  const voiceMode = useEnvStore((st) => st.voiceMode);
  const setVoiceMode = useEnvStore((st) => st.setVoiceMode);
  const speechRate = useEnvStore((st) => st.speechRate);
  const setSpeechRate = useEnvStore((st) => st.setSpeechRate);
  const kokoroEnabled = useEnvStore((st) => st.kokoroEnabled);
  const setKokoroEnabled = useEnvStore((st) => st.setKokoroEnabled);
  const kokoroVoice = useEnvStore((st) => st.kokoroVoice);
  const setKokoroVoice = useEnvStore((st) => st.setKokoroVoice);
  const kokoro = useKokoroStatus();
  const { catalog, installed, progress, selected, select, download, cancel, remove } =
    useVoiceModels();

  const voiceActions = React.useMemo<MenuAction[]>(
    () =>
      KOKORO_VOICES.map((v) => ({
        id: v.id,
        title: v.label,
        state: v.id === kokoroVoice ? ('on' as const) : ('off' as const),
      })),
    [kokoroVoice]
  );

  const voiceLabel = KOKORO_VOICES.find((v) => v.id === kokoroVoice)?.label ?? kokoroVoice;

  // Trailing control for the single Kokoro row: Download → (spinner + Cancel) → Remove.
  const kokoroTrailing = !kokoroEnabled ? (
    <TextButton label="Download" color={accent} onPress={() => setKokoroEnabled(true)} />
  ) : kokoro.isReady ? (
    <IconButton
      systemImage="trash"
      label="Remove the Kokoro voice"
      color={error}
      onPress={() => {
        setKokoroEnabled(false); // unmount/free the engine…
        void deleteKokoroModel(); // …and reclaim the ~300 MB on disk
      }}
    />
  ) : kokoro.error ? (
    <TextButton
      label="Remove"
      color={error}
      onPress={() => {
        setKokoroEnabled(false);
        void deleteKokoroModel(); // clear any partially-written files after a failed load
      }}
    />
  ) : (
    <View style={styles.trailing}>
      <ActivityIndicator size="small" color={accent} />
      <TextButton label="Cancel" color={error} onPress={() => setKokoroEnabled(false)} />
    </View>
  );

  return (
    <>
      <Group title="Talk to Lucid" footer={TALK_FOOTER} scheme={scheme}>
        <Row>
          <Text style={[styles.rowLabel, styles.rowText, { color: s.foreground }]}>
            Show mic in chat
          </Text>
          <Switch
            value={voiceMode}
            onValueChange={setVoiceMode}
            trackColor={{ true: accent, false: s.outline }}
            thumbColor={voiceMode ? s.card : s.background}
          />
        </Row>
      </Group>

      {/* Recognition is its own section (a real header) rather than a muted label wedged
          between the toggle and the first engine — that read as an orphaned list row. */}
      {voiceMode ? (
        <Group title="Recognition" footer={RECOGNITION_FOOTER} scheme={scheme}>
          <EngineRow
            label="Apple (on-device)"
            detail="Free · built in · instant"
            selected={selected === null}
            onSelect={() => select(null)}
            scheme={scheme}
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
              scheme={scheme}
            />
          ))}
        </Group>
      ) : null}

      <Group title="Lucid's Voice" footer={LUCID_VOICE_FOOTER} scheme={scheme}>
        {/* No leading icon, so the title lines up flush-left with the Voice / Speed rows
            below it instead of sitting indented behind a speaker glyph. */}
        <Row>
          <View style={styles.rowText}>
            <Text style={[styles.rowLabel, { color: s.foreground }]}>Kokoro voice (on-device)</Text>
            <Text style={[styles.rowDetail, { color: s.muted }]}>
              {kokoroDetail(kokoroEnabled, kokoro)}
            </Text>
          </View>
          {kokoroTrailing}
        </Row>
        {kokoroEnabled ? (
          <Row>
            <Text style={[styles.rowLabel, styles.rowText, { color: s.foreground }]}>Voice</Text>
            {/* Preview + picker as one tight trailing cluster so the play button hugs the
                dropdown instead of floating in the middle of the row. */}
            <View style={styles.trailing}>
              {kokoro.isReady ? (
                <IconButton
                  systemImage="play.circle.fill"
                  label="Preview this voice"
                  color={accent}
                  onPress={() => void speakAloud(PREVIEW_LINE)}
                />
              ) : null}
              <MenuView
                actions={voiceActions}
                onPressAction={({ nativeEvent }) => setKokoroVoice(nativeEvent.event)}>
                {/* A View, not a Pressable: MenuView wraps the trigger in its own Pressable and a
                    second one here would claim the touch. */}
                <View
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={`Voice: ${voiceLabel}`}
                  style={styles.dropdown}>
                  <Text style={[styles.rowLabel, { color: s.foreground }]}>{voiceLabel}</Text>
                  <SfIcon name="chevron.down" size={16} color={s.muted} />
                </View>
              </MenuView>
            </View>
          </Row>
        ) : null}
        {kokoroEnabled ? (
          // Wider than the two-line rows above it, so the segments get their own line rather than
          // squeezing three labels into whatever the label leaves over.
          <Row style={styles.stackedRow}>
            <Text style={[styles.rowLabel, { color: s.foreground }]}>Speed</Text>
            <Segmented
              options={[
                { id: 'slow', label: 'Slow' },
                { id: 'normal', label: 'Normal' },
                { id: 'fast', label: 'Fast' },
              ]}
              value={rateTag(speechRate)}
              onChange={(v) => setSpeechRate(rateValue(v))}
              scheme={scheme}
            />
          </Row>
        ) : null}
      </Group>
    </>
  );
}

const styles = StyleSheet.create({
  group: { marginTop: 18 },
  groupTitle: {
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0.4,
    marginLeft: 32,
    marginBottom: 6,
    textTransform: 'uppercase',
  },
  card: { marginHorizontal: 16, borderRadius: 16, overflow: 'hidden' },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  groupFooter: { fontSize: 12, marginHorizontal: 32, marginTop: 6, lineHeight: 16 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    minHeight: 56,
  },
  // The Speed row puts its label above the segments rather than beside them.
  stackedRow: { flexDirection: 'column', alignItems: 'stretch', gap: 10 },
  rowText: { flex: 1, gap: 1 },
  rowLabel: { fontSize: 15 },
  rowDetail: { fontSize: 12 },
  trailing: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  radio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
  track: { width: 90, height: 4, borderRadius: 2, overflow: 'hidden' },
  trackFill: { height: 4, borderRadius: 2 },
  textButton: { paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8 },
  textButtonLabel: { fontSize: 14, fontWeight: '600' },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dropdown: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 6 },
  segmented: {
    flexDirection: 'row',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 100,
    overflow: 'hidden',
  },
  segment: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
  },
  segmentLabel: { fontSize: 14, fontWeight: '600' },
});
