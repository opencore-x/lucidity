import * as React from 'react';
import {
  Alert,
  Linking,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { MenuView, type MenuAction, type MenuComponentRef } from '@expo/ui/community/menu';

import { SfIcon } from '@/lib/icons/sfToLucide';
import { ANDROID_ACCENT, SURFACES } from '@/lib/androidTheme';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useEnvStore } from '@/stores/envStore';
import { useVoicePreview } from '@/hooks/useVoicePreview';
// Copy and derivations are shared with the iOS file, see voiceSettings.ts.
import {
  rateTag,
  rateValue,
  ANDROID_ENGINE_LABEL,
  ANDROID_RECOGNITION_FOOTER,
  ANDROID_TTS_SETTINGS_PATH,
  ANDROID_VOICE_FOOTER,
  ANDROID_VOICE_VALUE,
  SPOKEN_REPLIES_FOOTER,
  TALK_FOOTER,
} from './voiceSettings';

/**
 * Android uses the phone's speech recognition and text-to-speech engines, so it needs no
 * download management. The rows follow the iOS screen (setting on the left, current value on
 * the right) so the two read the same, and the voice itself is chosen in Android's own
 * text-to-speech settings, which the Voice row opens. The shared accent prop is replaced by the
 * Android palette below.
 */

const SPEEDS = [
  { id: 'slow', label: 'Slow' },
  { id: 'normal', label: 'Normal' },
  { id: 'fast', label: 'Fast' },
];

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

/** A setting with its current value on the right. Pressable only when there is something to
 *  open, and then the trailing icon says what kind of thing. */
function ValueRow({
  label,
  value,
  icon,
  onPress,
  scheme,
}: {
  label: string;
  value: string;
  icon?: string;
  onPress?: () => void;
  scheme: Scheme;
}) {
  const s = SURFACES[scheme];
  return (
    <Row onPress={onPress}>
      <Text style={[styles.rowLabel, styles.rowText, { color: s.foreground }]}>{label}</Text>
      <Text style={[styles.rowValue, { color: s.muted }]} numberOfLines={1}>
        {value}
      </Text>
      {icon ? <SfIcon name={icon} size={18} color={s.muted} /> : null}
    </Row>
  );
}

/**
 * Speaking speed as a Material dropdown, the chosen speed ticked.
 *
 * The menu hangs off a 1x1 anchor rather than wrapping the row, for the reason `TaskRow.android`
 * spells out: `MenuView` re-hosts its trigger inside Compose and sizes it from the RN content, so a
 * full-width row inside it is measuring against itself. The anchor sits at the value's end of the
 * row so the menu opens under the value.
 */
function SpeedRow({
  value,
  onChange,
  scheme,
}: {
  value: string;
  onChange: (v: string) => void;
  scheme: Scheme;
}) {
  const menuRef = React.useRef<MenuComponentRef>(null);
  const actions = React.useMemo<MenuAction[]>(
    () => SPEEDS.map((o) => ({ id: o.id, title: o.label, state: o.id === value ? 'on' : 'off' })),
    [value]
  );
  return (
    <View>
      {/* Before the row, so the row paints over it and the anchor never takes a touch. */}
      <MenuView
        ref={menuRef}
        actions={actions}
        onPressAction={({ nativeEvent }) => onChange(nativeEvent.event)}
        style={styles.menuAnchor}>
        <View style={styles.menuAnchorDot} />
      </MenuView>
      <ValueRow
        label="Speaking speed"
        value={SPEEDS.find((o) => o.id === value)?.label ?? 'Normal'}
        icon="chevron.down"
        onPress={() => menuRef.current?.show()}
        scheme={scheme}
      />
    </View>
  );
}

/** Not a public `Settings` constant, so a phone whose Settings app doesn't answer it gets the path. */
function openTtsSettings() {
  Linking.sendIntent('com.android.settings.TTS_SETTINGS').catch(() =>
    Alert.alert('Couldn’t open voice settings', `Find it in ${ANDROID_TTS_SETTINGS_PATH}.`)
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
        <ValueRow label="Recognition" value={ANDROID_ENGINE_LABEL} scheme={scheme} />
      </Group>

      <Group
        title="Spoken replies"
        footer={`${SPOKEN_REPLIES_FOOTER} ${ANDROID_VOICE_FOOTER}`}
        scheme={scheme}>
        <ValueRow
          label="Voice"
          value={ANDROID_VOICE_VALUE}
          icon="arrow.up.right"
          onPress={openTtsSettings}
          scheme={scheme}
        />
        <SpeedRow
          value={rateTag(speechRate)}
          onChange={(v) => {
            preview.stop();
            setSpeechRate(rateValue(v));
          }}
          scheme={scheme}
        />
        <Row onPress={() => void preview.toggle()}>
          <Text style={[styles.rowLabel, styles.rowText, { color: s.foreground }]}>
            {preview.playing ? 'Stop preview' : 'Preview voice'}
          </Text>
          <SfIcon
            name={preview.playing ? 'stop.circle.fill' : 'play.circle.fill'}
            size={24}
            color={accent}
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
  rowText: { flex: 1, gap: 1 },
  rowLabel: { fontSize: 16 },
  rowValue: { fontSize: 16, flexShrink: 1 },
  menuAnchor: { position: 'absolute', right: 16, bottom: 0, width: 1, height: 1 },
  menuAnchorDot: { width: 1, height: 1 },
});
