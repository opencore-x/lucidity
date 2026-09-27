import * as React from 'react';
import { View } from 'react-native';
import type { VoiceInput } from '@/hooks/useVoiceInput';
import { PlanningButton, PlanningCard, PlanningText } from './controls';
import { PlanningField, type PlanningFieldHandle } from './field';

export function PlanningCapture({ text, onChange, voice, busy, locked, onMic, onReview, onManual, fieldRef }: {
  text: string; onChange: (text: string) => void; voice: VoiceInput; busy: boolean; locked: boolean;
  onMic: () => void; onReview: () => void; onManual: () => void; fieldRef: React.Ref<PlanningFieldHandle>;
}) {
  const active = voice.recording || voice.opening || voice.stopping;
  const status = voice.opening ? 'Getting ready…' : voice.recording ? 'Listening' : voice.stopping ? 'Finishing your words…' : 'Your words';
  return <View style={{ gap: 22, paddingTop: 20 }}>
    <PlanningText size={36} bold>Make room for what matters.</PlanningText>
    <PlanningText muted>Tell us what you want to work on. Mention the project with a task number, like “Lucidity task 37”.</PlanningText>
    <PlanningCard>
      <PlanningText size={13} muted>{status}</PlanningText>
      <PlanningField ref={fieldRef} value={text} onChange={onChange} label="What’s important today?" multiline editable={!active && !busy && !locked} />
      {!!voice.partial && <PlanningText size={20} muted>{voice.partial}</PlanningText>}
    </PlanningCard>
    {!!voice.error && <PlanningText>{voice.error}</PlanningText>}
    <PlanningButton label={voice.opening ? 'Cancel opening' : voice.recording ? 'Done speaking' : voice.stopping ? 'Finishing…' : 'Keep talking'}
      microphone={!active} secondary={!active} disabled={voice.stopping || busy || locked || voice.supported === false} onPress={onMic} />
    <PlanningButton label={busy ? 'Finding your tasks…' : 'Review my plan'} disabled={!text.trim() || active || busy || locked} onPress={onReview} />
    <PlanningButton label="Add tasks myself" secondary disabled={busy || active || locked} onPress={onManual} />
  </View>;
}
