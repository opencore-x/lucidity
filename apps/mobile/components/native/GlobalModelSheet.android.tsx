import * as React from 'react';
import { Modal, Pressable, ScrollView, Text, View, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RotateCw } from 'lucide-react-native';
import { useColorScheme } from '@/hooks/useColorScheme';
import {
  agentModelChoices,
  agentModelDescription,
  findAgentModel,
} from '@/lib/agentModels';
import { useModelSheetStore } from '@/stores/modelSheetStore';
import { useModelSheetSettings } from '@/hooks/useModelSheetSettings';
import { ModelEffortSlider } from './ModelEffortSlider';

export function GlobalModelSheet() {
  const { isPresented, close, role } = useModelSheetStore();
  const {
    ready, scoped, saving, provider, catalog, model, effort, writable, setProvider, setModel, setEffort,
    error: settingsError, refresh: refreshSettings,
  } = useModelSheetSettings();
  const { models, error, loading, refreshing, refresh, availability } = catalog;
  const enabled = ready && writable.canSend && !saving;
  const canChoose = enabled && availability.canSend && models.length > 0;
  const notice = !writable.canSend ? writable : !availability.canSend ? availability : null;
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
    action: () => void,
    available: boolean,
  ) => (
    <Pressable
      key={id}
      testID={id}
      accessibilityRole="radio"
      accessibilityState={{ checked, disabled: !available }}
      disabled={!available}
      onPress={action}
      style={{
        minHeight: 56,
        paddingVertical: 14,
        flexDirection: 'row',
        gap: 12,
        alignItems: 'center',
        opacity: available ? 1 : 0.5,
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
      onRequestClose={close}>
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
          <Text style={{ color, fontSize: 20, fontWeight: '600', flex: 1 }}>
            {role === 'chat' ? 'Chat & Voice model' : scoped ? 'Conversation model' : 'Coding model'}
          </Text>
          {saving ? <ActivityIndicator /> : null}
          <Pressable accessibilityRole="button" onPress={close} style={{ padding: 12 }}>
            <Text style={{ color: accent }}>Done</Text>
          </Pressable>
        </View>
        <ScrollView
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
          <Text style={{ color: muted, paddingTop: 12 }}>Agent</Text>
          {scoped ? <Text style={{ color, paddingVertical: 12 }}>{provider === 'claude' ? 'Claude' : 'Codex'}</Text> : (
            <View accessibilityRole="radiogroup" style={{
              flexDirection: 'row', borderRadius: 12, padding: 4, marginTop: 8,
              backgroundColor: dark ? '#29292D' : '#E7E7EC',
            }}>
              {(['claude', 'codex'] as const).map(value => (
                <Pressable key={value} accessibilityRole="radio"
                  accessibilityState={{ checked: value === provider, disabled: !enabled }} disabled={!enabled}
                  onPress={() => setProvider(role, value)} style={{
                    flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 9,
                    backgroundColor: value === provider ? (dark ? '#45454D' : '#FFFFFF') : 'transparent',
                  }}>
                  <Text style={{ color, fontSize: 15, fontWeight: value === provider ? '600' : '400' }}>
                    {value === 'claude' ? 'Claude' : 'Codex'}
                  </Text>
                </Pressable>
              ))}
            </View>
          )}
          <Text style={{ color: muted, fontSize: 13, marginBottom: 16 }}>
            {scoped ? 'Model and effort changes apply only to this conversation.'
              : 'New conversations use this agent. Existing conversations keep theirs.'}
          </Text>
          <ModelEffortSlider key={`${provider}:${model}`} provider={provider} model={findAgentModel(models, model)}
            effort={effort} enabled={canChoose} color={color} muted={muted} onChange={(value) => setEffort(role, value)} />
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
            <Text style={{ color, fontSize: 16, fontWeight: '600' }}>Model</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Reload models" testID="reload-models"
              disabled={refreshing || !availability.canSend} onPress={refresh}
              style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}>
              {refreshing ? <ActivityIndicator /> : <RotateCw size={18} color={accent} />}
            </Pressable>
          </View>
          {loading ? <Text style={{ color: muted }}>Loading models…</Text> : null}
          {error ? <Text selectable style={{ color: muted }}>{error}</Text> : null}
          {agentModelChoices(models, model).map(option =>
            row(`model-${option.id}`, option.label, agentModelDescription(option, models), option.id === model,
              () => setModel(role, option.id, option), canChoose && (option.id === 'default' || !!findAgentModel(models, option.id)))
          )}
        </ScrollView>
      </View>
    </Modal>
  );
}
