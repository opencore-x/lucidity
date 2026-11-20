import * as React from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  ScrollView,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColorScheme } from '@/hooks/useColorScheme';
import { ThinkingOrb } from '@/components/native/thinking-orb';
import { useHandleOffer, useHandlePicker } from './useHandlePicker';

const SHEET_HEIGHT = 350;

/** Android's version of the "pick a handle" sheet: the same steps in a bottom card. */
export function HandlePromptSheet() {
  useHandleOffer();
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const insets = useSafeAreaInsets();
  const picker = useHandlePicker();
  const { phase } = picker;

  const color = dark ? '#F5F5F5' : '#202124';
  const muted = dark ? '#B6B6BE' : '#5F6368';
  const accent = dark ? '#90BFFF' : '#005DC0';
  const tone = { muted, bad: dark ? '#FFB4AB' : '#B3261E', good: dark ? '#7BD88F' : '#1E8E3E' };

  return (
    <Modal
      visible={picker.isPresented}
      transparent
      animationType="slide"
      onRequestClose={picker.dismiss}
      onDismiss={picker.reset}>
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
        {/* A stray tap outside must not throw away something the person typed. */}
        <Pressable
          style={styles.scrim}
          accessibilityLabel="Set up later"
          onPress={picker.dirty ? undefined : picker.dismiss}
        />
        <ScrollView keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, maxHeight: '100%' }} contentContainerStyle={[
            styles.card,
            { backgroundColor: dark ? '#1D1D20' : '#FFFFFF', paddingBottom: insets.bottom + 16 },
          ]}>
          {phase === 'pick' ? (
            <>
              <View style={[styles.identity, { backgroundColor: dark ? '#2B2B30' : '#EEF0F4' }]}><Text style={{ fontSize: 22, color: muted }}>@</Text><View style={{ flex: 1 }}><Text style={{ color, fontSize: 15, fontWeight: '600' }}>{picker.name}</Text><Text style={{ color: muted, fontSize: 13, marginTop: 3 }}>{picker.canonical ? `@${picker.canonical}` : 'Your place in Lucidity'}</Text></View></View>
              <Text style={[styles.title, { color }]}>Choose your @handle</Text>
              <Text style={[styles.body, { color: muted }]}>
                A familiar name for the people you work with.
              </Text>
              <View style={[styles.field, { backgroundColor: dark ? '#2B2B30' : '#EEF0F4' }]}>
                <Text style={{ color: muted, fontSize: 17 }}>@</Text>
                <TextInput
                  accessibilityLabel="Your handle"
                  value={picker.raw}
                  onChangeText={picker.onChangeText}
                  placeholder="handle"
                  placeholderTextColor={muted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  maxLength={40}
                  returnKeyType="done"
                  onSubmitEditing={() => void picker.save()}
                  style={[styles.input, { color }]}
                />
                {picker.checking ? <ActivityIndicator /> : null}
              </View>
              <Text style={[styles.hint, { color: picker.hint ? tone[picker.hint.tone] : muted }]}>
                {picker.hint?.text ?? ' '}
              </Text>
              {picker.availabilityError && <Pressable accessibilityRole="button" onPress={picker.retryAvailability} style={styles.later}><Text style={{ color: accent }}>Check again</Text></Pressable>}
              <Pressable
                accessibilityRole="button"
                disabled={!picker.canSave}
                onPress={() => void picker.save()}
                style={[styles.save, { backgroundColor: accent, opacity: picker.canSave ? 1 : 0.4 }]}>
                <Text style={[styles.saveLabel, { color: dark ? '#00315F' : '#FFFFFF' }]}>Use this handle</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={picker.dismiss} style={styles.later}>
                <Text style={{ color: muted, fontSize: 15 }}>Set up later</Text>
              </Pressable>
            </>
          ) : (
            <View style={styles.saving}>
              <ThinkingOrb
                state="searching"
                size={112}
                theme={dark ? 'dark' : 'light'}
                paused={phase === 'done'}
              />
              <Text style={[styles.savingTitle, { color }]}>
                {phase === 'done' ? `You're @${picker.saved}` : `Claiming @${picker.saved}`}
              </Text>
              <Text style={[styles.savingBody, { color: muted }]}>
                {phase === 'done' ? 'People can find and message you with this.' : 'Just a moment.'}
              </Text>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.4)' },
  card: {
    minHeight: SHEET_HEIGHT,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingHorizontal: 24,
    paddingTop: 28,
  },
  identity: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16, borderRadius: 16, marginBottom: 22 },
  title: { fontSize: 24, fontWeight: '700' },
  body: { fontSize: 15, marginTop: 6, marginBottom: 20 },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 12,
    paddingHorizontal: 14,
  },
  input: { flex: 1, fontSize: 17, paddingVertical: 12 },
  hint: { fontSize: 13, minHeight: 18, marginTop: 8, marginBottom: 18 },
  save: { borderRadius: 24, paddingVertical: 14, alignItems: 'center' },
  saveLabel: { fontSize: 16, fontWeight: '600' },
  later: { alignItems: 'center', paddingVertical: 14 },
  saving: { flex: 1, minHeight: SHEET_HEIGHT - 60, alignItems: 'center', justifyContent: 'center' },
  savingTitle: { fontSize: 17, fontWeight: '600', marginTop: 28 },
  savingBody: { fontSize: 15, marginTop: 6, textAlign: 'center' },
});
