import * as React from 'react';
import {
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { SfIcon } from '@/lib/icons/sfToLucide';
import { ANDROID_ACCENT, SURFACES } from '@/lib/androidTheme';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useEnvStore } from '@/stores/envStore';
import { speakAloud } from '@/lib/voice/tts/speaker';
// Copy and derivations are shared with the iOS file, see voiceSettings.ts.
import {
  rateTag,
  rateValue,
  ANDROID_ENGINE_DETAIL,
  ANDROID_ENGINE_LABEL,
  ANDROID_LUCID_VOICE_FOOTER,
  ANDROID_RECOGNITION_FOOTER,
  ANDROID_VOICE_ROW_DETAIL,
  ANDROID_VOICE_ROW_LABEL,
  PREVIEW_LINE,
  TALK_FOOTER,
} from './voiceSettings';

/**
 * Android twin of the Voice settings sections.
 *
 * This used to mirror the iOS screen row for row, with two of the three sections deliberately
 * inert on the theory that a screen quietly losing half its rows on one platform is how the two
 * drift apart. That was the wrong call and it is worth writing down why, because the reasoning
 * still sounds right: an inert row is not neutral, it is a claim. The engine picker offered
 * "Apple (on-device)" on a phone that has never had it. The footer promised a Whisper download
 * for better accuracy. The Kokoro row settled on "Preparing…" and stayed there, with a Download
 * button beside it that started a ~300 MB fetch nothing on Android could load and no error state
 * to say so. Three rows lying in three different ways is worse drift than three rows missing.
 *
 * So the sections are the same three, and every control in them now does what it says:
 *
 * - Recognition names the engine that actually runs (`android.speech.SpeechRecognizer`, Google's
 *   on nearly every phone) instead of offering a choice between engines that do not exist here.
 *   It is a plain row rather than a radio because there is nothing to pick, and no download rows
 *   because `lib/voice/catalog.ts` returns an empty catalog on Android for the reason above.
 * - Lucid's voice is `expo-speech`, the phone's own TTS. Always installed, so there is nothing
 *   to download, remove or wait for, and the whole download/progress/cancel apparatus the iOS
 *   file needs is simply absent here rather than reproduced and disabled.
 * - Speed is real: it maps onto `TextToSpeech.setSpeechRate` through `deviceTts`.
 *
 * The voice PICKER is gone rather than relabelled. Its four options are Kokoro voice ids, and
 * Android's voice list belongs to the system TTS engine, which owns its own settings screen. The
 * footer says where that is.
 *
 * What else changed from the iOS file, and why:
 *
 * - The sections are drawn here rather than handed to `Section` from the shim. The shim's row box
 *   is one size for every row, and these rows are two-line labels with a trailing control. The
 *   geometry below is deliberately the shim's (16pt gutters, a 16pt-radius tonal card, hairline
 *   separators inset 16pt) so this screen does not jump against the settings screens that are
 *   still shim-drawn.
 * - The `accent` prop is not read. It arrives as iOS system blue; Android's palette is seeded
 *   from black and has no hue in it, so the accent has to come from `ANDROID_ACCENT`. The prop
 *   stays in the signature so both platforms take the same props.
 * - The speed picker is a set of Material segmented buttons rather than SwiftUI's segmented
 *   `Picker`.
 */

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

/** A two-line row that states a fact rather than offering a choice: what the engine is, and
 *  where it runs. No radio, because one option is not a selection. */
function InfoRow({
  label,
  detail,
  scheme,
  trailing,
}: {
  label: string;
  detail: string;
  scheme: Scheme;
  trailing?: React.ReactNode;
}) {
  const s = SURFACES[scheme];
  return (
    <Row>
      <View style={styles.rowText}>
        <Text style={[styles.rowLabel, { color: s.foreground }]}>{label}</Text>
        <Text style={[styles.rowDetail, { color: s.muted }]}>{detail}</Text>
      </View>
      {trailing}
    </Row>
  );
}

/** A round icon button, for the voice preview. */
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
 *  accent, so the label keeps the ordinary foreground colour in both schemes. An accent fill on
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

/**
 * Voice settings, split by direction (#295):
 *  - "Talk to Lucid" (input): the mic toggle, and, once the mic is on, which recogniser hears you.
 *  - "Lucid's voice" (output): the reply voice and how fast it speaks.
 * Rendered as sections inside the Settings list.
 */
export function VoiceSettingsSection(_props: { accent: string }) {
  const { colorScheme } = useColorScheme();
  const scheme: Scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const s = SURFACES[scheme];
  const accent = ANDROID_ACCENT[scheme];

  const voiceMode = useEnvStore((st) => st.voiceMode);
  const setVoiceMode = useEnvStore((st) => st.setVoiceMode);
  const speechRate = useEnvStore((st) => st.speechRate);
  const setSpeechRate = useEnvStore((st) => st.setSpeechRate);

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
          between the toggle and the engine row, which read as an orphaned list row. */}
      {voiceMode ? (
        <Group title="Recognition" footer={ANDROID_RECOGNITION_FOOTER} scheme={scheme}>
          <InfoRow label={ANDROID_ENGINE_LABEL} detail={ANDROID_ENGINE_DETAIL} scheme={scheme} />
        </Group>
      ) : null}

      <Group title="Lucid's Voice" footer={ANDROID_LUCID_VOICE_FOOTER} scheme={scheme}>
        <InfoRow
          label={ANDROID_VOICE_ROW_LABEL}
          detail={ANDROID_VOICE_ROW_DETAIL}
          scheme={scheme}
          trailing={
            <IconButton
              systemImage="play.circle.fill"
              label="Preview this voice"
              color={accent}
              onPress={() => void speakAloud(PREVIEW_LINE)}
            />
          }
        />
        {/* Wider than the row above it, so the segments get their own line rather than squeezing
            three labels into whatever the label leaves over. */}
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
      </Group>
    </>
  );
}

const styles = StyleSheet.create({
  group: { marginTop: 18 },
  // Matches the shim's Section header, which is where every untwinned screen gets one.
  // Material 3 subheaders are sentence case; uppercase was a Material 2 habit.
  groupTitle: {
    fontSize: 14,
    fontWeight: '600',
    marginLeft: 32,
    marginBottom: 6,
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
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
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
