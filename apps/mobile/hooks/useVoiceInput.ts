import * as React from 'react';
import { resolveSttEngine } from '@/lib/voice/stt';
import { LUCID_VOCAB } from '@/lib/voice/vocab';
import { useEnvStore } from '@/stores/envStore';

export interface VoiceInput {
  /** null until we've checked engine availability, then whether STT is usable on this device. */
  supported: boolean | null;
  /** Actively capturing (tap-to-toggle: on until the user taps stop or a final lands). */
  recording: boolean;
  /** Live interim transcript to show in the composer while speaking (Apple streams these). */
  partial: string;
  error: string | null;
  /** Tap handler: start if idle, stop-and-commit if recording. */
  toggle: () => void;
  /** Discard the in-flight capture without committing (e.g. voice mode turned off). */
  cancel: () => void;
}

/**
 * Push-to-talk speech input for the Ask Lucid composer (#290). Wraps whichever `SttEngine`
 * is active (Apple default; a downloaded Whisper model later) behind a tap-to-toggle mic:
 * tap to start, tap again (or the recognizer's final) to commit the transcript via `onFinal`.
 *
 * Tap-to-toggle rather than hold-to-talk because @expo/ui's SwiftUI Button doesn't cleanly
 * expose press-in/press-out; this also matches #290's "tap-to-stop".
 */
export function useVoiceInput(opts: {
  /** Voice mode is on. When it flips off mid-capture we abort cleanly. */
  enabled: boolean;
  /** Commit a final transcript (non-empty). */
  onFinal: (text: string) => void;
  /** Fired the instant capture starts — the screen uses it to stop any TTS (barge-in). */
  onRecordingStart?: () => void;
}): VoiceInput {
  const { enabled, onFinal, onRecordingStart } = opts;
  const sttModelId = useEnvStore((s) => s.sttModelId);
  const engine = React.useMemo(() => resolveSttEngine(sttModelId), [sttModelId]);

  const [supported, setSupported] = React.useState<boolean | null>(null);
  const [recording, setRecording] = React.useState(false);
  const [partial, setPartial] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const recordingRef = React.useRef(false);

  // Keep the latest callbacks without re-subscribing the engine each render.
  const onFinalRef = React.useRef(onFinal);
  onFinalRef.current = onFinal;
  const onStartRef = React.useRef(onRecordingStart);
  onStartRef.current = onRecordingStart;

  React.useEffect(() => {
    let alive = true;
    void engine.isAvailable().then((ok) => alive && setSupported(ok));
    return () => {
      alive = false;
    };
  }, [engine]);

  const finish = React.useCallback(() => {
    recordingRef.current = false;
    setRecording(false);
    setPartial('');
  }, []);

  const start = React.useCallback(async () => {
    if (recordingRef.current) return;
    setError(null);
    const granted = await engine.requestPermissions();
    if (!granted) {
      setError('Microphone / speech permission is off — enable it in Settings.');
      return;
    }
    recordingRef.current = true;
    setRecording(true);
    setPartial('');
    onStartRef.current?.(); // barge-in: silence Lucid before we listen
    try {
      await engine.start({
        contextualStrings: LUCID_VOCAB,
        onPartial: (t) => setPartial(t),
        onFinal: (t) => {
          finish();
          const trimmed = t.trim();
          if (trimmed) onFinalRef.current(trimmed);
        },
        onError: (m) => {
          finish();
          setError(m);
        },
      });
    } catch (e) {
      finish();
      setError(e instanceof Error ? e.message : 'Could not start recording');
    }
  }, [engine, finish]);

  const stop = React.useCallback(() => {
    if (!recordingRef.current) return;
    void engine.stop(); // a final transcript still arrives via onFinal/end
  }, [engine]);

  const cancel = React.useCallback(() => {
    if (!recordingRef.current) return;
    void engine.abort();
    finish();
  }, [engine, finish]);

  const toggle = React.useCallback(() => {
    if (recordingRef.current) stop();
    else void start();
  }, [start, stop]);

  // Voice mode off (or unmount) while capturing → discard, don't leave the mic hot.
  React.useEffect(() => {
    if (!enabled && recordingRef.current) cancel();
  }, [enabled, cancel]);
  // On unmount / engine switch: stop the mic and release any heavy engine resources (a loaded
  // Whisper model context). No-op for the Apple engine.
  React.useEffect(
    () => () => {
      void engine.abort();
      void engine.dispose?.();
    },
    [engine],
  );

  return { supported, recording, partial, error, toggle, cancel };
}
