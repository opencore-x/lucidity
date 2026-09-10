import * as React from 'react';
import { Modal, Pressable, ScrollView, Text, View, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useAgentModels } from '@/hooks/useAgentModels';
import {
  agentModelChoices,
  agentEffortChoices,
  agentModelDescription,
  findAgentModel,
} from '@/lib/agentModels';
import { useModelSheetStore } from '@/stores/modelSheetStore';
import { useDaemonConfigStore, roleModel, roleEffort } from '@/stores/daemonConfigStore';
import { useComputerAvailability } from '@/stores/computerStore';

export function GlobalModelSheet() {
  const { isPresented, close, onDismissed, role } = useModelSheetStore();
  const { config, setProvider, setModel, setEffort } = useDaemonConfigStore();
  const provider = config?.[`${role}Provider`] ?? 'claude';
  const available = useComputerAvailability('models');
  const writable = useComputerAvailability('setConfig');
  const { models, error, loading, refresh } = useAgentModels(
    provider,
    isPresented && available.canSend
  );
  const model = config ? roleModel(config, role) : 'default';
  const effort = config ? roleEffort(config, role) : 'auto';
  const selected = findAgentModel(models, model);
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const color = dark ? '#F5F5F5' : '#202124';
  const muted = dark ? '#B6B6BE' : '#5F6368';
  const accent = dark ? '#90BFFF' : '#005DC0';
  const insets = useSafeAreaInsets();
  const row = (id: string, title: string, detail: string, checked: boolean, action: () => void) => (
    <Pressable
      key={id}
      accessibilityRole="radio"
      accessibilityState={{ checked, disabled: !writable.canSend || !config }}
      disabled={!writable.canSend || !config}
      onPress={action}
      style={{ paddingVertical: 14, gap: 4 }}>
      <Text style={{ color: checked ? accent : color, fontSize: 17 }}>
        {checked ? '✓ ' : ''}
        {title}
      </Text>
      {detail ? (
        <Text selectable style={{ color: muted, fontSize: 13 }}>
          {detail}
        </Text>
      ) : null}
    </Pressable>
  );
  return (
    <Modal
      visible={isPresented}
      animationType="slide"
      onRequestClose={close}
      onDismiss={onDismissed}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1, backgroundColor: dark ? '#161618' : '#F7F7FA' }}
        contentContainerStyle={{
          padding: 24,
          paddingTop: insets.top + 16,
          paddingBottom: insets.bottom + 24,
        }}>
        <View
          style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={{ color, fontSize: 22, fontWeight: '600' }}>
            {role === 'chat' ? 'Chat & Voice model' : 'Coding model'}
          </Text>
          <Pressable accessibilityRole="button" onPress={close} style={{ padding: 12 }}>
            <Text style={{ color: accent }}>Done</Text>
          </Pressable>
        </View>
        <Text selectable style={{ color: muted, marginVertical: 12 }}>
          Defaults for new conversations. Open conversations keep their provider.
        </Text>
        {!available.canSend ? (
          <Text selectable style={{ color: muted }}>
            {available.title}. {available.detail}
          </Text>
        ) : null}
        {row('claude', 'Claude', '', provider === 'claude', () => setProvider(role, 'claude'))}
        {row('codex', 'Codex', '', provider === 'codex', () => setProvider(role, 'codex'))}
        {loading ? <ActivityIndicator /> : null}
        {error ? (
          <View>
            <Text selectable style={{ color: muted }}>
              {error}
            </Text>
            <Pressable accessibilityRole="button" onPress={refresh} style={{ paddingVertical: 12 }}>
              <Text style={{ color: accent }}>Retry</Text>
            </Pressable>
          </View>
        ) : null}
        {agentModelChoices(models, model).map((option) =>
          row(
            option.id,
            option.label,
            agentModelDescription(option, models),
            option.id === model,
            () => setModel(role, option.id, option)
          )
        )}
        <Text style={{ color, fontSize: 20, fontWeight: '600', marginTop: 18 }}>Effort</Text>
        {agentEffortChoices(selected, effort).map((option) =>
          row(option.value, option.label, option.blurb, option.value === effort, () =>
            setEffort(role, option.value)
          )
        )}
      </ScrollView>
    </Modal>
  );
}
