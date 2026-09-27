import * as React from 'react';
import { View } from 'react-native';
import type { VoiceInput } from '@/hooks/useVoiceInput';
import { PlanningButton, PlanningText } from './controls';
import { PlanningField, type PlanningFieldHandle } from './field';

export function PlanningCapture({ text, onChange, voice, busy, locked, fieldRef, autoFocus, onFocus }: {
  autoFocus: boolean; text: string; onChange: (text: string) => void; voice: VoiceInput; busy: boolean; locked: boolean;
  fieldRef: React.Ref<PlanningFieldHandle>; onFocus: () => void;
}) {
  const active = voice.recording || voice.opening || voice.stopping;
  return <View style={{ flexGrow: 1, gap: 22 }}>
    <View style={{ gap: 12 }}>
      <PlanningText size={38} bold>{'What’s on\nyour mind?'}</PlanningText>
      <PlanningText muted>{'Talk it through, in any order.\nWe’ll help you find the tasks in it.'}</PlanningText>
    </View>
    <View style={{ minHeight: 190, flexGrow: 1, paddingTop: 8 }}>
      {active ? <PlanningText size={23}>{[text.trim(), voice.partial].filter(Boolean).join('\n') || 'Start wherever you like…'}</PlanningText>
        : <PlanningField autoFocus={autoFocus} onFocus={onFocus} ref={fieldRef} value={text} onChange={onChange} label="Today I want to…" multiline editable={!busy && !locked} />}
    </View>
  </View>;
}

export function PlanningCaptureActions({ text, voice, busy, locked, onMic, onReview, onManual }: {
  text: string; voice: VoiceInput; busy: boolean; locked: boolean;
  onMic: () => void; onReview: () => void; onManual: () => void;
}) {
  const active = voice.recording || voice.opening || voice.stopping;
  return <View style={{ gap: 8 }}>
    {active && <PlanningText size={13} muted style={{ textAlign: 'center' }}>{voice.opening ? 'Getting the microphone ready…' : voice.stopping ? 'Finishing your words…' : 'Listening. Take your time.'}</PlanningText>}
    {!!voice.error && <PlanningText size={13} muted>{voice.error}</PlanningText>}
    {active ? <PlanningButton label={voice.opening ? 'Cancel opening' : voice.stopping ? 'Finishing…' : 'Done speaking'}
      disabled={voice.stopping || busy || locked} onPress={onMic} /> : <>
      <PlanningButton label={busy ? 'Finding your tasks…' : 'Review my plan'} disabled={!text.trim() || busy || locked} onPress={onReview} />
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ flex: 1 }}><PlanningButton label="Speak" microphone secondary disabled={busy || locked || voice.supported === false} onPress={onMic} /></View>
        <View style={{ flex: 1 }}><PlanningButton label="Choose tasks" secondary disabled={busy || locked} onPress={onManual} /></View>
      </View>
    </>}
  </View>;
}
