import * as React from 'react';
import { resolveSttEngine } from '@/lib/voice/stt';
import { LUCID_VOCAB } from '@/lib/voice/vocab';
import { useEnvStore } from '@/stores/envStore';
import type { SttEngine } from '@/lib/voice/types';

export interface VoiceInput {
  /** null until we've checked engine availability, then whether STT is usable on this device. */
  supported: boolean | null;
  /** Actively capturing. */
  recording: boolean;
  /** Live interim transcript to show in the composer while speaking. */
  partial: string;
  error: string | null;
  /** Tap handler: start if idle, stop-and-commit if recording. */
  toggle: () => void;
  /** Discard the in-flight capture without committing (e.g. voice mode turned off). */
  cancel: () => void;
}

// Trailing-silence window AFTER you stop talking → auto-stop. Whisper's window is a touch longer
// than Apple's because its transcription arrives in chunks ~1–2s apart (a very short window would
// fire in the gap between chunks and cut you off mid-sentence). It used to be much longer to survive
// Whisper hallucinating during silence; the Silero VAD (whisperStt) now gates that out — no words
// arrive while you're quiet — so the timer fires reliably and we can keep it snappy. Apple streams
// words continuously, so it can be tighter still.
const SILENCE_APPLE_MS = 1400;
const SILENCE_WHISPER_MS = 2500;
// Backstop if NO speech is ever detected (you tapped but didn't talk, or the recognizer is silent).
// Only armed until the first word arrives, so it can never cut you off before you've spoken.
const NO_SPEECH_MS = 9000;
// Absolute ceiling on a single capture so the mic can never run away.
const MAX_MS = 30000;

/**
 * Push-to-talk speech input for the Ask Lucid composer (#290). Wraps whichever `SttEngine`
 * is active (Apple default; a downloaded Whisper model) behind a tap-to-toggle mic.
 *
 * Crucially, WE own when a capture ends — we don't trust the recognizer to auto-stop or to honor
 * `stop()` (on some iOS builds it doesn't, which left the mic listening forever). Every end path —
 * the engine's own final, a silence timeout, the user tapping stop, or the hard cap — funnels
 * through `commit()`, which force-`abort()`s the native mic, resets the UI, and emits the
 * transcript exactly once. That makes it reliably one-shot: talk → one reply → done.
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
  const resolvedEngine = React.useMemo(() => resolveSttEngine(sttModelId), [sttModelId]);
  // The engine we'll actually use. Starts as the selected one, but falls back to Apple if that
  // engine isn't usable (e.g. a Whisper model that was selected but isn't downloaded), so tapping
  // the mic degrades to the built-in recognizer instead of erroring.
  const [engine, setEngine] = React.useState<SttEngine>(resolvedEngine);

  const [supported, setSupported] = React.useState<boolean | null>(null);
  const [recording, setRecording] = React.useState(false);
  const [partial, setPartial] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);

  const recordingRef = React.useRef(false);
  const committedRef = React.useRef(false);
  const lastPartialRef = React.useRef('');
  const silenceTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const maxTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const onFinalRef = React.useRef(onFinal);
  onFinalRef.current = onFinal;
  const onStartRef = React.useRef(onRecordingStart);
  onStartRef.current = onRecordingStart;

  React.useEffect(() => {
    let alive = true;
    void (async () => {
      // Selected engine usable? (Whisper → its model is downloaded; Apple → device supports it.)
      const okSelected = await resolvedEngine.isAvailable();
      if (!alive) return;
      if (okSelected) {
        setEngine(resolvedEngine);
        setSupported(true);
        return;
      }
      // Selected model missing/unavailable → fall back to the built-in Apple recognizer.
      const apple = resolveSttEngine(null);
      const okApple = await apple.isAvailable();
      if (!alive) return;
      setEngine(apple);
      setSupported(okApple);
    })();
    return () => {
      alive = false;
    };
  }, [resolvedEngine]);

  const clearTimers = React.useCallback(() => {
    if (silenceTimer.current) clearTimeout(silenceTimer.current);
    if (maxTimer.current) clearTimeout(maxTimer.current);
    silenceTimer.current = null;
    maxTimer.current = null;
  }, []);

  const finish = React.useCallback(() => {
    recordingRef.current = false;
    setRecording(false);
    setPartial('');
    clearTimers();
  }, [clearTimers]);

  // The one true end path: close the mic hard, reset, and emit the transcript once.
  const commit = React.useCallback(
    (text: string) => {
      if (committedRef.current) return;
      committedRef.current = true;
      void engine.abort(); // force the native mic shut — don't rely on it ending itself
      finish();
      const t = (text ?? '').trim();
      if (t) onFinalRef.current(t);
    },
    [engine, finish]
  );

  // (Re)start the trailing-silence countdown — called on every word, so it only ends after you
  // actually stop talking. Window depends on the engine's cadence.
  const armSilence = React.useCallback(() => {
    if (silenceTimer.current) clearTimeout(silenceTimer.current);
    const ms = engine.id === 'apple' ? SILENCE_APPLE_MS : SILENCE_WHISPER_MS;
    silenceTimer.current = setTimeout(() => commit(lastPartialRef.current), ms);
  }, [commit, engine]);

  const start = React.useCallback(async () => {
    if (recordingRef.current) return;
    setError(null);
    // Belt-and-suspenders: never try to start an engine whose model isn't there (avoids the raw
    // native "model not found" error if the mic is tapped before the Apple fallback resolves).
    if (!(await engine.isAvailable())) {
      setError(
        'Voice recognition is not ready — download a model in Settings, or switch to Apple.'
      );
      return;
    }
    const granted = await engine.requestPermissions();
    if (!granted) {
      setError('Microphone / speech permission is off — enable it in Settings.');
      return;
    }
    committedRef.current = false;
    lastPartialRef.current = '';
    recordingRef.current = true;
    setRecording(true);
    setPartial('');
    onStartRef.current?.(); // barge-in: silence Lucid before we listen
    try {
      // Tear down any lingering session first — a prior capture (or one left running before a JS
      // reload) keeps the native recognizer/context alive, and starting again throws
      // "already capturing". A short settle lets the native teardown finish before we re-open.
      await engine.abort();
      await new Promise((r) => setTimeout(r, 120));
      await engine.start({
        contextualStrings: LUCID_VOCAB,
        onPartial: (t) => {
          lastPartialRef.current = t;
          setPartial(t);
          armSilence(); // reset the quiet countdown on every word
        },
        // Treat the engine's "final" as authoritative when it does fire (Apple), but the commit
        // path is the same regardless of whether it does.
        onFinal: (t) => {
          lastPartialRef.current = t || lastPartialRef.current;
          commit(lastPartialRef.current);
        },
        onError: (m) => {
          finish();
          setError(m);
        },
      });
      // Do NOT pre-arm the short silence timer — that cut off before the first word (Whisper needs
      // ~2s before it emits anything). Only a long "no speech at all" backstop until words arrive;
      // onPartial then hands over to the trailing-silence timer.
      silenceTimer.current = setTimeout(() => commit(lastPartialRef.current), NO_SPEECH_MS);
      maxTimer.current = setTimeout(() => commit(lastPartialRef.current), MAX_MS);
    } catch (e) {
      finish();
      setError(e instanceof Error ? e.message : 'Could not start recording');
    }
  }, [engine, finish, commit, armSilence]);

  // Manual stop (tap the mic while recording): commit whatever we have. Always works — it aborts
  // the mic directly instead of asking the recognizer to stop.
  const stop = React.useCallback(() => {
    if (!recordingRef.current) return;
    commit(lastPartialRef.current);
  }, [commit]);

  const cancel = React.useCallback(() => {
    committedRef.current = true; // suppress any late commit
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
      clearTimers();
      void engine.abort();
      void engine.dispose?.();
    },
    [engine, clearTimers]
  );

  return { supported, recording, partial, error, toggle, cancel };
}
