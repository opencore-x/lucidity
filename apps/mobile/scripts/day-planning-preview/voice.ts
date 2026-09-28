import * as React from 'react';
import type { VoiceInput } from '../../hooks/useVoiceInput';
export function useVoiceInput({ onFinal }: { onFinal: (text: string) => void }): VoiceInput {
  const [recording, setRecording] = React.useState(false);
  return { supported: true, opening: false, stopping: false, recording, open: recording,
    partial: recording ? 'Work on Lucidity task 37 first. Then call Nitin before lunch.' : '',
    error: null, tier: 'Basic', openSession: () => setRecording(true), closeSession: () => setRecording(false), cancel: () => setRecording(false),
    toggle: () => { setRecording(false); onFinal('Work on Lucidity task 37 first. Then call Nitin before lunch.'); },
  };
}
