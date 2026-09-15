import * as React from 'react';
import { Alert } from 'react-native';
import { speakAloud, stopAloud } from '@/lib/voice/tts/speaker';
import { PREVIEW_LINE } from '@/components/native/voiceSettings';

/** A preview owns its playback, including synthesis time, and stops when the screen closes. */
export function useVoicePreview() {
  const active = React.useRef(false);
  const generation = React.useRef(0);
  const [playing, setPlaying] = React.useState(false);
  const stop = React.useCallback(() => {
    generation.current++;
    const wasActive = active.current;
    active.current = false;
    setPlaying(false);
    if (wasActive) void stopAloud().catch(() => {});
  }, []);
  React.useEffect(
    () => () => {
      generation.current++;
      if (active.current) void stopAloud().catch(() => {});
      active.current = false;
    },
    []
  );
  const toggle = React.useCallback(async () => {
    if (active.current) {
      stop();
      return;
    }
    const current = ++generation.current;
    active.current = true;
    setPlaying(true);
    try {
      await speakAloud(PREVIEW_LINE);
    } catch {
      if (current === generation.current) {
        void stopAloud().catch(() => {});
        Alert.alert('Couldn’t play the preview', 'Please try again once the voice is ready.');
      }
    } finally {
      if (current === generation.current) {
        active.current = false;
        setPlaying(false);
      }
    }
  }, [stop]);
  return { playing, toggle, stop };
}
