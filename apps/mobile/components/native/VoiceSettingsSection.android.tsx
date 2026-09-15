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
import { useVoicePreview } from '@/hooks/useVoicePreview';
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
  TALK_FOOTER,
} from './voiceSettings';

/**
 * Android uses the phone's speech recognition and text-to-speech engines, so it needs no
 * download management. Keep the dictation, preview, and speed controls native to Android.
 * The shared accent prop is replaced by the Android palette below.
 */

type Scheme = 'dark' | 'light';

/** A grouped settings section: subheader, tonal card of rows, and footer. */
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

export function VoiceSettingsSection(_props: { accent: string }) {
  const { colorScheme } = useColorScheme();
  const scheme: Scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const s = SURFACES[scheme];
  const accent = ANDROID_ACCENT[scheme];

  const preview = useVoicePreview();
  const voiceMode = useEnvStore((st) => st.voiceMode);
  const setVoiceMode = useEnvStore((st) => st.setVoiceMode);
  const speechRate = useEnvStore((st) => st.speechRate);
  const setSpeechRate = useEnvStore((st) => st.setSpeechRate);

  return (
    <>
      <Group
        title="Dictation"
        footer={`${TALK_FOOTER} ${ANDROID_RECOGNITION_FOOTER}`}
        scheme={scheme}>
        <Row>
          <Text style={[styles.rowLabel, styles.rowText, { color: s.foreground }]}>
            Microphone in chat
          </Text>
          <Switch
            accessibilityLabel="Microphone in chat"
            value={voiceMode}
            onValueChange={setVoiceMode}
            trackColor={{ true: accent, false: s.outline }}
            thumbColor={voiceMode ? s.card : s.background}
          />
        </Row>
        <InfoRow label={ANDROID_ENGINE_LABEL} detail={ANDROID_ENGINE_DETAIL} scheme={scheme} />
      </Group>

      <Group title="Spoken replies" footer={ANDROID_LUCID_VOICE_FOOTER} scheme={scheme}>
        <InfoRow
          label={ANDROID_VOICE_ROW_LABEL}
          detail={ANDROID_VOICE_ROW_DETAIL}
          scheme={scheme}
        />
        <Row onPress={() => void preview.toggle()}>
          <SfIcon
            name={preview.playing ? 'stop.circle.fill' : 'play.circle.fill'}
            size={24}
            color={accent}
          />
          <Text style={[styles.rowLabel, { color: s.foreground }]}>
            {preview.playing ? 'Stop preview' : 'Preview voice'}
          </Text>
        </Row>
        {/* Wider than the row above it, so the segments get their own line rather than squeezing
            three labels into whatever the label leaves over. */}
        <Row style={styles.stackedRow}>
          <Text style={[styles.rowLabel, { color: s.foreground }]}>Speaking speed</Text>
          <Segmented
            options={[
              { id: 'slow', label: 'Slow' },
              { id: 'normal', label: 'Normal' },
              { id: 'fast', label: 'Fast' },
            ]}
            value={rateTag(speechRate)}
            onChange={(v) => {
              preview.stop();
              setSpeechRate(rateValue(v));
            }}
            scheme={scheme}
          />
        </Row>
      </Group>
    </>
  );
}

const styles = StyleSheet.create({
  group: { marginTop: 22 },
  // Material 3 subheaders are sentence case; uppercase was a Material 2 habit.
  groupTitle: {
    fontSize: 16,
    fontWeight: '600',
    marginLeft: 24,
    marginBottom: 10,
  },
  card: { marginHorizontal: 16, borderRadius: 22, overflow: 'hidden' },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 16 },
  groupFooter: { fontSize: 13, marginHorizontal: 24, marginTop: 10, lineHeight: 19 },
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
  rowLabel: { fontSize: 16 },
  rowDetail: { fontSize: 13, marginTop: 3 },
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
