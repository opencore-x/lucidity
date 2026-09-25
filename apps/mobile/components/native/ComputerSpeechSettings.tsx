import * as React from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Check, ChevronDown } from 'lucide-react-native';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerAvailability } from '@/stores/computerStore';
import { useDaemonConfigStore } from '@/stores/daemonConfigStore';
import { useColorScheme } from '@/hooks/useColorScheme';
import { SURFACES } from '@/lib/androidTheme';

/**
 * The computer's speech model and the means to change it. Uses the computer's catalog, so adding
 * an engine does not require a phone release. The iOS computer screen draws this natively; the
 * component below is the Android one.
 */
export function useComputerSpeech() {
  const config = useDaemonConfigStore((state) => state.config);
  const account = useDaemonConfigStore((state) => state.account);
  const availability = useComputerAvailability('setConfig');
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    setSaving(false);
    setError(null);
  }, [account]);
  const speech = config?.speech ?? null;
  const sttModel = config?.sttModel ?? null;
  const selected = speech?.models.find((model) => model.id === sttModel) ?? null;
  const choose = (modelId: string, onSaved?: () => void) => {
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
        onSaved?.();
      },
      (message) => {
        if (useDaemonConfigStore.getState().account !== account) return;
        setSaving(false);
        setError(message);
      }
    );
  };
  const footer =
    error ??
    (!availability.canSend
      ? availability.detail
      : speech?.available
        ? 'Transcribes recordings on this computer. Models download on first use. Changes apply to your next recording.'
        : (speech?.reason ?? null));
  return { speech, sttModel, selected, availability, saving, choose, footer };
}

export function ComputerSpeechSettings() {
  const account = useDaemonConfigStore((state) => state.account);
  const { speech, sttModel, selected, availability, saving, choose, footer } = useComputerSpeech();
  // Open for one account only, so switching accounts closes it without an effect.
  const [openFor, setOpenFor] = React.useState<typeof account | undefined>(undefined);
  const expanded = openFor === account;
  const setExpanded = (open: boolean) => setOpenFor(open ? account : undefined);
  const { colorScheme } = useColorScheme();
  const s = SURFACES[colorScheme === 'dark' ? 'dark' : 'light'];
  const colors = {
    surface: s.card,
    text: s.foreground,
    muted: s.muted,
    accent: s.accent,
    border: s.separator,
  };
  if (!speech) return null;
  return (
    <View style={{ gap: 8 }}>
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: 22,
          overflow: 'hidden',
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
                  checked: model.id === sttModel,
                  disabled: saving || !availability.canSend,
                }}
                disabled={saving || !availability.canSend}
                onPress={() => choose(model.id, () => setExpanded(false))}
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
                {model.id === sttModel ? <Check size={18} color={colors.accent} /> : null}
              </Pressable>
            ))
          : null}
      </View>
      <Text
        accessibilityLiveRegion="polite"
        style={{ color: colors.muted, fontSize: 12, lineHeight: 18, paddingHorizontal: 4 }}>
        {footer}
      </Text>
    </View>
  );
}
