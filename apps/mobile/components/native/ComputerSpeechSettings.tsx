import * as React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Check, ChevronDown } from 'lucide-react-native';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerAvailability } from '@/stores/computerStore';
import { useDaemonConfigStore } from '@/stores/daemonConfigStore';
import { useColorScheme } from '@/hooks/useColorScheme';

/** Uses the computer's catalog, so adding an engine does not require a phone release. */
export function ComputerSpeechSettings() {
  const config = useDaemonConfigStore((state) => state.config);
  const account = useDaemonConfigStore((state) => state.account);
  const availability = useComputerAvailability('setConfig');
  const [expanded, setExpanded] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    setSaving(false);
    setExpanded(false);
    setError(null);
  }, [account]);
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const colors = {
    surface: dark ? '#18181C' : '#FFFFFF',
    text: dark ? '#F8F6EF' : '#202124',
    muted: dark ? '#A1A1AC' : '#626270',
    accent: dark ? '#B6A1FF' : '#6541C1',
    border: dark ? '#29292F' : '#E5E5EC',
  };
  const speech = config?.speech;
  if (!speech) return null;
  const selected = speech.models.find((model) => model.id === config.sttModel);
  const choose = (modelId: string) => {
    const client = getSharedRoomClient();
    if (!client || !availability.canSend || saving) return;
    const account = useDaemonConfigStore.getState().account;
    setSaving(true);
    setError(null);
    client.setConfig(
      { sttModel: modelId },
      false,
      (next) => {
        if (useDaemonConfigStore.getState().account !== account) return;
        useDaemonConfigStore.getState().applyServerConfig(next);
        setSaving(false);
        setExpanded(false);
      },
      (message) => {
        if (useDaemonConfigStore.getState().account !== account) return;
        setSaving(false);
        setError(message);
      }
    );
  };
  return (
    <View style={{ gap: 8 }}>
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: 22,
          borderWidth: 1,
          borderColor: colors.border,
        }}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded(!expanded)}
          style={{
            minHeight: 64,
            padding: 16,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
          }}>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={{ color: colors.text, fontSize: 16 }}>Speech recognition</Text>
            <Text style={{ color: colors.muted, fontSize: 14 }}>
              {selected?.label ?? 'Choose a model'}
            </Text>
          </View>
          {saving ? (
            <ActivityIndicator color={colors.accent} />
          ) : (
            <ChevronDown size={18} color={colors.muted} />
          )}
        </Pressable>
        {expanded
          ? speech.models.map((model) => (
              <Pressable
                key={model.id}
                accessibilityRole="radio"
                accessibilityState={{
                  checked: model.id === config.sttModel,
                  disabled: saving || !availability.canSend,
                }}
                disabled={saving || !availability.canSend}
                onPress={() => choose(model.id)}
                style={{
                  minHeight: 60,
                  padding: 16,
                  borderTopWidth: 1,
                  borderColor: colors.border,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                }}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={{ color: colors.text, fontSize: 16 }}>{model.label}</Text>
                  <Text style={{ color: colors.muted, fontSize: 13 }}>{model.description}</Text>
                </View>
                {model.id === config.sttModel ? <Check size={18} color={colors.accent} /> : null}
              </Pressable>
            ))
          : null}
      </View>
      <Text
        accessibilityLiveRegion="polite"
        style={{ color: colors.muted, fontSize: 12, lineHeight: 18, paddingHorizontal: 4 }}>
        {error ??
          (!availability.canSend
            ? availability.detail
            : speech.available
              ? 'Transcribes recordings on this computer. Models download on first use. Changes apply to your next recording.'
              : speech.reason)}
      </Text>
    </View>
  );
}
