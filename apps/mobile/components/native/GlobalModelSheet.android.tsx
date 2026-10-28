import * as React from 'react';
import { Modal, Pressable, ScrollView, Text, View, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { effortLabel } from '@lucidity/shared';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useAgentModels } from '@/hooks/useAgentModels';
import {
  agentModelChoices,
  agentEffortChoices,
  agentModelDescription,
  findAgentModel,
} from '@/lib/agentModels';
import { useModelSheetStore } from '@/stores/modelSheetStore';
import { useModelSheetSettings } from '@/hooks/useModelSheetSettings';
import { useComputerAvailability } from '@/stores/computerStore';

export function GlobalModelSheet() {
  const { isPresented, close, onDismissed, role, level, back, drillToEffort } =
    useModelSheetStore();
  const {
    ready, scoped, saving, provider, model, effort, writable, setProvider, setModel, setEffort,
    error: settingsError, refresh: refreshSettings,
  } = useModelSheetSettings();
  const available = useComputerAvailability('models');
  const { models, error, loading, refresh } = useAgentModels(
    provider,
    isPresented && available.canSend
  );
  const selected = findAgentModel(models, model);
  const enabled = ready && writable.canSend && !saving;
  const notice = !writable.canSend ? writable : !available.canSend ? available : null;
  const effortPage = level === 1;
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const color = dark ? '#F5F5F5' : '#202124';
  const muted = dark ? '#B6B6BE' : '#5F6368';
  const accent = dark ? '#90BFFF' : '#005DC0';
  const insets = useSafeAreaInsets();
  const row = (
    id: string,
    title: string,
    detail: string | undefined,
    checked: boolean,
    action: () => void
  ) => (
    <Pressable
      key={id}
      testID={id}
      accessibilityRole="radio"
      accessibilityState={{ checked, disabled: !enabled || loading }}
      disabled={!enabled || loading}
      onPress={action}
      style={{
        minHeight: 56,
        paddingVertical: 14,
        flexDirection: 'row',
        gap: 12,
        alignItems: 'center',
        opacity: enabled ? 1 : 0.5,
      }}>
      <View style={{ flex: 1, gap: 4 }}>
        <Text style={{ color, fontSize: 17 }}>{title}</Text>
        {detail ? <Text style={{ color: muted, fontSize: 13 }}>{detail}</Text> : null}
      </View>
      <Text style={{ color: accent, width: 20 }}>{checked ? '✓' : ''}</Text>
    </Pressable>
  );
  return (
    <Modal
      visible={isPresented}
      animationType="slide"
      onRequestClose={effortPage ? back : close}
      onDismiss={onDismissed}>
      <View
        style={{ flex: 1, backgroundColor: dark ? '#161618' : '#F7F7FA', paddingTop: insets.top }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: 20,
            paddingVertical: 8,
            gap: 12,
          }}>
          {effortPage ? (
            <Pressable
              accessibilityRole="button"
              onPress={back}
              style={{ minHeight: 44, justifyContent: 'center' }}>
              <Text style={{ color: accent }}>Back</Text>
            </Pressable>
          ) : null}
          <Text style={{ color, fontSize: 20, fontWeight: '600', flex: 1 }}>
            {effortPage
              ? 'Reasoning effort'
              : role === 'chat'
                ? 'Chat & Voice model'
                : scoped ? 'Conversation model' : 'Coding model'}
          </Text>
          {saving ? <ActivityIndicator /> : null}
          <Pressable accessibilityRole="button" onPress={close} style={{ padding: 12 }}>
            <Text style={{ color: accent }}>Done</Text>
          </Pressable>
        </View>
        <ScrollView
          key={effortPage ? 'effort' : 'models'}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ paddingHorizontal: 24, paddingBottom: insets.bottom + 24 }}>
          {notice ? (
            <Text selectable style={{ color: muted, paddingVertical: 12 }}>
              {notice.title}. {notice.detail}
            </Text>
          ) : null}
          {!ready && !notice && !settingsError ? <Text style={{ color: muted }}>Loading settings…</Text> : null}
          {settingsError ? (
            <View>
              <Text style={{ color: muted }}>{settingsError}</Text>
              <Pressable accessibilityRole="button" onPress={refreshSettings}
                style={{ minHeight: 44, justifyContent: 'center' }}>
                <Text style={{ color: accent }}>Retry loading settings</Text>
              </Pressable>
            </View>
          ) : null}
          {error ? (
            <View>
              <Text selectable style={{ color: muted }}>
                {error}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={refresh}
                style={{ paddingVertical: 12 }}>
                <Text style={{ color: accent }}>Retry loading models</Text>
              </Pressable>
            </View>
          ) : null}
          {effortPage ? (
            <>
              <Text style={{ color: muted, paddingVertical: 12 }}>
                {scoped
                  ? 'Higher effort spends more time reasoning. Applies only to this conversation.'
                  : 'Higher effort spends more time reasoning. Applies to the next message using this provider.'}
              </Text>
              {loading ? <ActivityIndicator /> : null}
              {agentEffortChoices(selected, effort).map((option) =>
                row(
                  `effort-${option.value}`,
                  option.label,
                  option.blurb,
                  option.value === effort,
                  () => setEffort(role, option.value)
                )
              )}
            </>
          ) : (
            <>
              {scoped ? <Text style={{ color, paddingVertical: 12 }}>{provider === 'claude' ? 'Claude' : 'Codex'}</Text> : (
                <View
                  accessibilityRole="radiogroup"
                  style={{
                    flexDirection: 'row',
                    borderRadius: 12,
                    padding: 4,
                    backgroundColor: dark ? '#29292D' : '#E7E7EC',
                    marginTop: 12,
                  }}>
                  {(['claude', 'codex'] as const).map((value) => (
                    <Pressable
                      key={value}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: value === provider, disabled: !enabled }}
                      disabled={!enabled}
                      onPress={() => setProvider(role, value)}
                      style={{
                        flex: 1,
                        minHeight: 44,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: 9,
                        backgroundColor:
                          value === provider ? (dark ? '#45454D' : '#FFFFFF') : 'transparent',
                      }}>
                      <Text
                        style={{
                          color,
                          fontSize: 15,
                          fontWeight: value === provider ? '600' : '400',
                        }}>
                        {value === 'claude' ? 'Claude' : 'Codex'}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}
              <Text style={{ color: muted, fontSize: 13, paddingVertical: 12 }}>
                {scoped
                  ? 'Model and effort changes apply only to this conversation.'
                  : 'New conversations use this provider. Existing conversations keep theirs.'}
              </Text>
              <Pressable
                testID="model-picker-effort"
                accessibilityRole="button"
                onPress={drillToEffort}
                style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56 }}>
                <Text style={{ color, fontSize: 17, flex: 1 }}>Effort</Text>
                <Text style={{ color: muted }}>{effortLabel(effort)} ›</Text>
              </Pressable>
              <Text style={{ color: muted, fontSize: 13, paddingTop: 16, paddingBottom: 4 }}>
                MODEL
              </Text>
              {loading ? <ActivityIndicator /> : null}
              {agentModelChoices(models, model).map((option) =>
                row(
                  `model-${option.id}`,
                  option.label,
                  agentModelDescription(option, models),
                  option.id === model,
                  () => setModel(role, option.id, option)
                )
              )}
            </>
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}
