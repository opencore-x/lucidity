import * as React from 'react';
import { View } from 'react-native';
import type { VoiceInput } from '@/hooks/useVoiceInput';
import { PlanningButton, PlanningText } from './controls';
import { PlanningField, type PlanningFieldHandle } from './field';

export function PlanningCapture({ text, onChange, voice, busy, locked, onMic, onReview, onManual, fieldRef, autoFocus }: {
  autoFocus: boolean; text: string; onChange: (text: string) => void; voice: VoiceInput; busy: boolean; locked: boolean;
  onMic: () => void; onReview: () => void; onManual: () => void; fieldRef: React.Ref<PlanningFieldHandle>;
}) {
  const active = voice.recording || voice.opening || voice.stopping;
  return <View style={{ flexGrow: 1, gap: 22 }}>
    <View style={{ gap: 12 }}>
      <PlanningText size={38} bold>{'What’s on\nyour mind?'}</PlanningText>
      <PlanningText muted>{'Talk it through, in any order.\nWe’ll help you find the tasks in it.'}</PlanningText>
    </View>
    <View style={{ minHeight: 190, flexGrow: 1, paddingTop: 8 }}>
      <PlanningField autoFocus={autoFocus} ref={fieldRef} value={text} onChange={onChange} label="Today I want to…" multiline editable={!active && !busy && !locked} />
      {!!voice.partial && <PlanningText size={23}>{voice.partial}</PlanningText>}
    </View>
    <View style={{ gap: 8 }}>
      {active && <PlanningText size={13} muted style={{ textAlign: 'center' }}>{voice.opening ? 'Getting the microphone ready…' : voice.stopping ? 'Finishing your words…' : 'Listening. Take your time.'}</PlanningText>}
      {!!voice.error && <PlanningText size={13} muted>{voice.error}</PlanningText>}
      {active ? <PlanningButton label={voice.opening ? 'Cancel opening' : voice.stopping ? 'Finishing…' : 'Done speaking'}
        disabled={voice.stopping || busy || locked} onPress={onMic} /> : <>
        <PlanningButton label={busy ? 'Finding your tasks…' : 'Review my plan'} disabled={!text.trim() || busy || locked} onPress={onReview} />
        <PlanningButton label={text.trim() ? 'Keep talking' : 'Say it out loud'} microphone secondary
          disabled={busy || locked || voice.supported === false} onPress={onMic} />
      </>}
      <PlanningButton label="Choose tasks myself" secondary disabled={busy || active || locked} onPress={onManual} />
    </View>
  </View>;
}
