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
  /** Live interim transcript to show while speaking. */
  partial: string;
  error: string | null;
  /** Press-and-hold: begin capturing (mic button pressed down). */
  start: () => void;
  /** Press-and-hold: stop capturing and commit the transcript (mic button released / finger left). */
  stop: () => void;
  /** Discard the in-flight capture without committing (e.g. voice mode turned off). */
  cancel: () => void;
  /** Human label for the active engine's tier — "Basic" (Apple) or "Advanced" (Whisper). Reflects
   *  the engine actually in use, so it reads "Basic" if a selected Whisper model isn't downloaded. */
  tier: 'Basic' | 'Advanced';
}

// Absolute ceiling on a single hold so the mic can never run away (a stuck press, a phone in a
// pocket). Release normally ends a turn long before this.
const MAX_MS = 30000;

/**
 * Press-and-hold speech input for the Lucid composer (#290). Wraps whichever `SttEngine` is active
 * (Apple default; a downloaded Whisper model) behind a hold-to-talk button.
 *
 * The end of a turn is the user releasing the button — `stop()` calls `engine.stop()`, which commits
 * the transcript (Whisper transcribes the buffered tail; Apple fires its final). No silence timer,
 * no reliance on the recognizer auto-stopping — which is what made the old auto-stop flaky (Whisper
 * hallucinates words during quiet, so a trailing-silence timer never fired). `abort()` is reserved
 * for discard (barge-in / voice mode off).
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
  // engine isn't usable (e.g. a Whisper model that was selected but isn't downloaded), so holding
  // the mic degrades to the built-in recognizer instead of erroring.
  const [engine, setEngine] = React.useState<SttEngine>(resolvedEngine);

  const [supported, setSupported] = React.useState<boolean | null>(null);
  const [recording, setRecording] = React.useState(false);
  const [partial, setPartial] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);

  // True while the user is holding the button. Checked after every await in start() so a quick
  // tap (release before the mic finished opening) never leaves the mic hot.
  const activeRef = React.useRef(false);
  const recordingRef = React.useRef(false);
  const committedRef = React.useRef(false);
  const lastPartialRef = React.useRef('');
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
    if (maxTimer.current) clearTimeout(maxTimer.current);
    maxTimer.current = null;
  }, []);

  const finish = React.useCallback(() => {
    recordingRef.current = false;
    setRecording(false);
    setPartial('');
    clearTimers();
  }, [clearTimers]);

  // Reset the UI and emit the transcript exactly once. Does NOT touch the engine — the caller has
  // already ended (stop) or discarded (abort) the capture.
  const commit = React.useCallback(
    (text: string) => {
      if (committedRef.current) return;
      committedRef.current = true;
      finish();
      const t = (text ?? '').trim();
      if (t) onFinalRef.current(t);
    },
    [finish]
  );

  const startCapture = React.useCallback(async () => {
    if (recordingRef.current) return;
    setError(null);
    // Belt-and-suspenders: never try to start an engine whose model isn't there (avoids the raw
    // native "model not found" error if the mic is held before the Apple fallback resolves).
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
    if (!activeRef.current) return; // released before the mic could open (a quick tap)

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
      if (!activeRef.current) {
        // Released during teardown → don't open the mic at all.
        finish();
        void engine.abort();
        return;
      }
      await engine.start({
        contextualStrings: LUCID_VOCAB,
        onPartial: (t) => {
          lastPartialRef.current = t;
          setPartial(t);
        },
        // Treat the engine's "final" as authoritative when it fires (Apple's async final, or
        // Whisper's on stop) — it funnels through the same one-shot commit.
        onFinal: (t) => {
          lastPartialRef.current = t || lastPartialRef.current;
          commit(lastPartialRef.current);
        },
        onError: (m) => {
          // A mid-capture recognizer hiccup (no speech, a transient service error). Just end the
          // capture quietly — surfacing it as an alert while you're holding the mic is only noise.
          // Actionable, pre-flight problems (permission off, model missing) still alert above.
          finish();
          if (__DEV__) console.warn('[voice] capture error (ignored):', m);
        },
      });
      maxTimer.current = setTimeout(() => {
        commit(lastPartialRef.current);
        void engine.abort();
      }, MAX_MS);
      if (!activeRef.current) {
        // Released while engine.start() was still resolving → end the capture we just opened.
        void endCaptureRef.current();
      }
    } catch (e) {
      finish();
      setError(e instanceof Error ? e.message : 'Could not start recording');
    }
  }, [engine, finish, commit]);

  // Stop capturing and commit. `engine.stop()` commits the transcript (Whisper transcribes the
  // buffered tail then fires onFinal; Apple stops the session → async final). If the engine produced
  // nothing to commit, fall back to the last interim we saw so a turn is never silently dropped.
  const endCapture = React.useCallback(async () => {
    activeRef.current = false;
    clearTimers();
    if (!recordingRef.current) {
      // Released before capture actually opened — make sure nothing lingers.
      void engine.abort();
      return;
    }
    try {
      await engine.stop();
    } catch {
      // already stopped
    }
    if (!committedRef.current) commit(lastPartialRef.current);
  }, [engine, clearTimers, commit]);
  // start() references endCapture (release-during-start race) before it's defined in closure order;
  // a ref keeps that call pointed at the latest implementation.
  const endCaptureRef = React.useRef(endCapture);
  endCaptureRef.current = endCapture;

  const cancel = React.useCallback(() => {
    activeRef.current = false;
    committedRef.current = true; // suppress any late commit
    void engine.abort();
    finish();
  }, [engine, finish]);

  // Press the mic button (down): begin a hold-to-talk capture.
  const start = React.useCallback(() => {
    activeRef.current = true;
    void startCapture();
  }, [startCapture]);

  // Release the mic button (up / finger left): end the capture and commit.
  const stop = React.useCallback(() => {
    void endCapture();
  }, [endCapture]);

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

  const tier: 'Basic' | 'Advanced' = engine.id === 'apple' ? 'Basic' : 'Advanced';

  return { supported, recording, partial, error, start, stop, cancel, tier };
}
