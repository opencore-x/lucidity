import * as React from 'react';
import { View } from 'react-native';
import type { PlanningProgress } from '@/lib/day-plan-interpretation';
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

export function PlanningCaptureActions({ text, voice, busy, locked, canUndoClear, onMic, onReview, onManual, onClear, onUndoClear, progress, onStop }: {
  text: string; voice: VoiceInput; busy: boolean; locked: boolean;
  progress: PlanningProgress; onStop: () => void;
  canUndoClear: boolean; onMic: () => void; onReview: () => void; onManual: () => void; onClear: () => void; onUndoClear: () => void;
}) {
  const active = voice.recording || voice.opening || voice.stopping;
  const hasWords = !!text.trim();
  return <View style={{ gap: 8 }}>
    {active && <PlanningText size={13} muted style={{ textAlign: 'center' }}>{voice.opening ? 'Getting the microphone ready…' : voice.stopping ? 'Finishing your words…' : 'Listening. Take your time.'}</PlanningText>}
    {!!voice.error && <PlanningText size={13} muted>{voice.error}</PlanningText>}
    {active ? <PlanningButton label={voice.opening ? 'Cancel opening' : voice.stopping ? 'Finishing…' : 'Done speaking'}
      disabled={voice.stopping || busy || locked} onPress={onMic} /> : <>
      {hasWords ? <PlanningButton key="review" label={busy ? ({ thinking: 'Thinking through your day…', searching: 'Finding your tasks…', matching: 'Checking task matches…' }[progress]) : 'Review my plan'} disabled={busy || locked} onPress={onReview} />
        : <PlanningButton key="speak" label="Speak" microphone disabled={busy || locked || voice.supported === false} onPress={onMic} />}
      {busy ? <PlanningButton label="Stop review" secondary onPress={onStop} /> : <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {hasWords && <>
          <View style={{ flex: 1 }}><PlanningButton label="Speak" microphone secondary disabled={busy || locked || voice.supported === false} onPress={onMic} /></View>
          <View style={{ flex: 1 }}><PlanningButton label="Clear text" secondary disabled={busy || locked} onPress={onClear} /></View>
        </>}
        {!hasWords && canUndoClear && <View style={{ flex: 1 }}><PlanningButton label="Undo clear" secondary disabled={busy || locked} onPress={onUndoClear} /></View>}
        <View style={{ flex: 1 }}><PlanningButton label="Choose tasks" secondary disabled={busy || locked} onPress={onManual} /></View>
      </View>}
    </>}
  </View>;
}
