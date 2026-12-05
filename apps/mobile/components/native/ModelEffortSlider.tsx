import { useState } from 'react';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, Text, View } from 'react-native';
import { effortLabel, type AgentModelOption, type ComputerProvider, type WorkspaceModelPreferences } from '@lucidity/shared';
import { agentEffortChoices, effortStopAt } from '@/lib/agentModels';

const gradients = {
  codex: ['#4d7dff', '#a17bff', '#7455e7'],
  claude: ['#ffd166', '#ffae56', '#e77d49'],
} as const;
const THUMB = 24;

export function ModelEffortSlider({ provider, model, effort, enabled, color, muted, onChange, onPreview }: {
  provider: ComputerProvider;
  model?: AgentModelOption;
  effort: string;
  enabled: boolean;
  color: string;
  muted: string;
  onChange: (value: WorkspaceModelPreferences['effort']) => void;
  onPreview?: (label?: string) => void;
}) {
  const options = agentEffortChoices(model);
  const last = options.length - 1;
  const selectable = enabled && last > 0;
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const selected = Math.max(0, options.findIndex(option => option.value === effort));
  const index = selectable && drag !== null ? Math.min(last, drag) : selected;
  const label = drag !== null && selectable ? options[index]!.label : effortLabel(effort);
  const stopAt = (x: number) => effortStopAt(x, width, THUMB, last);
  const preview = (stop: number | null) => {
    setDrag(stop);
    onPreview?.(stop === null ? undefined : options[stop]?.label);
  };
  const commit = (stop: number) => {
    const value = options[stop]?.value;
    if (selectable && value && value !== effort) onChange(value);
  };
  return (
    <View>
      {!onPreview ? <View style={styles.heading}>
        <Text style={{ color, fontSize: 16 }}>Reasoning effort</Text>
        <Text style={{ color: muted, fontSize: 14 }}>{label}</Text>
      </View> : null}
      <View
        accessible
        testID="model-effort-slider"
        accessibilityRole="adjustable"
        accessibilityLabel="Reasoning effort"
        accessibilityValue={{ min: 0, max: last, now: index, text: label }}
        accessibilityState={{ disabled: !selectable }}
        accessibilityActions={selectable ? [{ name: 'increment' }, { name: 'decrement' }] : []}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === 'increment') commit(Math.min(last, selected + 1));
          if (nativeEvent.actionName === 'decrement') commit(Math.max(0, selected - 1));
        }}
        onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
        onStartShouldSetResponder={() => selectable && width > THUMB}
        onResponderGrant={({ nativeEvent }) => preview(stopAt(nativeEvent.locationX))}
        onResponderMove={({ nativeEvent }) => preview(stopAt(nativeEvent.locationX))}
        onResponderRelease={({ nativeEvent }) => {
          preview(null);
          commit(stopAt(nativeEvent.locationX));
        }}
        onResponderTerminate={() => preview(null)}
        style={[styles.target, { opacity: selectable ? 1 : 0.45 }]}>
        <View pointerEvents="none" style={styles.trackLayer}>
          <LinearGradient colors={gradients[provider]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.track} />
          <View style={[styles.thumb, { left: last > 0 ? Math.max(0, width - THUMB) * index / last : 0 }]} />
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  heading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 12 },
  target: { minHeight: 44, justifyContent: 'center' },
  trackLayer: { height: THUMB, justifyContent: 'center' },
  track: { height: 14, borderRadius: 7 },
  thumb: { position: 'absolute', width: THUMB, height: THUMB, borderRadius: THUMB / 2, backgroundColor: '#fff', borderWidth: 1, borderColor: '#0003' },
});
