import * as React from 'react';
export function useVoiceInput(options: {
  enabled: boolean;
  onFinal(text: string): void;
  onRecordingStart(): void;
  rollOverAtCap?: boolean;
}) {
  const [recording, setRecording] = React.useState(false);
  const toggle = () => {
    if (recording) {
      setRecording(false);
      options.onFinal('Synthetic Kyoto capture saved in my private Journal.');
    } else if (options.enabled) {
      options.onRecordingStart();
      setRecording(true);
    }
  };
  return {
    recording,
    open: recording,
    stopping: false,
    supported: true,
    tier: 'On-device test',
    partial: recording ? 'Synthetic Kyoto capture…' : '',
    toggle,
    openSession: toggle,
  };
}
