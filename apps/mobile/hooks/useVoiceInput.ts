import * as React from 'react';
import { AppState, InteractionManager, Platform } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { useAndroidVoiceModels } from '@/lib/voice/androidVoiceModels';
import { ANDROID_PARAKEET_MODEL_ID, resolveSttEngine } from '@/lib/voice/stt';
import { spokenVocabulary } from '@/lib/voice/vocab';
import { useEnvStore } from '@/stores/envStore';
import type { SttEngine } from '@/lib/voice/types';

export interface VoiceInput {
  /** null until we've checked engine availability, then whether STT is usable on this device. */
  supported: boolean | null;
  /** Actively capturing — the mic tap is installed and speech is being heard. */
  recording: boolean;
  /** Tapped, but the mic isn't open yet (model load, session config). Nothing said during this
   *  is captured, so surface it as "getting ready" rather than as listening. */
  opening: boolean;
  /** Stop tapped, transcript not committed yet. `engine.stop()` has to unwind a native transcribe
   *  job (~1s on Whisper), so this is the window where the capture is over but the text hasn't
   *  arrived — the composer shows it as "Transcribing…" rather than a frozen waveform. */
  stopping: boolean;
  /** Live interim transcript to show while speaking. */
  partial: string;
  error: string | null;
  /** The voice session is open: the composer is a waveform instead of a text field, and stays that
   *  way across turns so you can keep talking without re-opening it each time. */
  open: boolean;
  /** Tap the mic: enter the session and start listening. */
  openSession: () => void;
  /** Leave the session entirely, discarding anything in flight. */
  closeSession: () => void;
  /** Within a session: listening → stop and commit; idle → listen again. */
  toggle: () => void;
  /** Discard the utterance in progress. Stays in the session — the way out is `closeSession`. */
  cancel: () => void;
  /** Human label for the active engine's tier — "Basic" (Apple) or "Advanced" (Whisper). Reflects
   *  the engine actually in use, so it reads "Basic" if a selected Whisper model isn't downloaded. */
  tier: 'Basic' | 'Advanced';
}

// Absolute ceiling on one capture so the mic can never run away (a session left open, a phone
// pocketed mid-dictation). A dead-man's switch, not a budget: the second tap, or the engine's own
// four-second pause, ends a turn long before this. Raised from two minutes because a longer pause
// means captures legitimately run longer — you can now stop and think without being cut off, so
// the ceiling has to sit well clear of any real utterance. Journal capture rolls over at the cap
// into a fresh segment rather than stopping (`rollOverAtCap`), so raising it doesn't lose work.
const MAX_MS = 240000;

// How long we'll wait for `engine.stop()` to unwind before committing anyway. Whisper's teardown
// (abort the in-flight inference slice, restore the audio session) is normally about a second.
const SETTLE_MAX_MS = 4000;

/** Mounted hooks per engine instance — see the unmount effect. Keyed by the engine itself because
 *  `resolveSttEngine` returns singletons, so identity is the right key and the map holds at most
 *  two entries. */
const engineConsumers = new Map<SttEngine, number>();

/**
 * Tap-to-talk speech input for the Lucid composer (#290). Wraps whichever `SttEngine` is active
 * (Apple default; a downloaded Whisper model) behind a single toggling mic button: tap to start
 * listening, tap again when you're done.
 *
 * The end of a turn is the user's second tap — `toggle()` calls `engine.stop()`, which commits the
 * transcript (Whisper transcribes the buffered tail; Apple fires its final). No silence timer, no
 * reliance on the recognizer auto-stopping — which is what made the old auto-stop flaky (Whisper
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
  /**
   * At the capture cap, commit what's been said and immediately open the next capture
   * instead of ending the session (#368).
   *
   * For a chat composer the cap ending the turn is right — you asked a question, two
   * minutes is a long question. For journalling it's wrong: someone narrating a drive is
   * mid-sentence at 2:00 and the session going quiet loses the rest of the story. Rolling
   * turns the cap into a segment boundary, which also bounds memory and means a crash
   * costs one segment rather than the whole drive.
   */
  rollOverAtCap?: boolean;
  /** End the turn on a pause instead of a second tap, for hands-free capture. See `SttStartOptions`. */
  endAfterPauseMs?: number;
}): VoiceInput {
  const { enabled, onFinal, onRecordingStart, rollOverAtCap = false, endAfterPauseMs } = opts;
  const androidModels = useAndroidVoiceModels();
  const sttModelId = useEnvStore((s) => s.sttModelId);
  const resolvedEngine = React.useMemo(() => resolveSttEngine(sttModelId), [sttModelId]);
  // The engine we'll actually use. Starts as the selected one, but falls back to Apple if that
  // engine isn't usable (e.g. a Whisper model that was selected but isn't downloaded), so holding
  // the mic degrades to the built-in recognizer instead of erroring.
  const [engine, setEngine] = React.useState<SttEngine>(resolvedEngine);

  const [supported, setSupported] = React.useState<boolean | null>(null);
  const [recording, setRecording] = React.useState(false);
  /** The gap between the opening tap and the mic tap actually being installed — model load,
   *  session config, teardown settle. Distinct from `recording` because nothing you say during it
   *  is heard; the UI owes you "getting ready", not a waveform. */
  const [opening, setOpening] = React.useState(false);
  const [stopping, setStopping] = React.useState(false);
  const [open, setOpen] = React.useState(false);
  const [partial, setPartial] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);

  // True from the opening tap until the capture ends (second tap, engine final, cap, cancel). It's
  // also the toggle's own state, and is re-checked after every await in startCapture() so a fast
  // double tap (stop before the mic finished opening) never leaves the mic hot.
  const activeRef = React.useRef(false);
  const recordingRef = React.useRef(false);
  // Mirrors `stopping` for the synchronous checks in toggle() — a tap during the teardown window
  // must be ignored, and React state won't have landed yet.
  const stoppingRef = React.useRef(false);
  /** Whether a capture has been opened in this process. The 120ms teardown settle only buys
   *  anything when there is a previous native session to unwind, so the very first capture skips
   *  it — that is 120ms straight off the front of the first thing you say. */
  const openedOnceRef = React.useRef(false);
  const committedRef = React.useRef(false);
  const lastPartialRef = React.useRef('');
  const maxTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const onFinalRef = React.useRef(onFinal);
  onFinalRef.current = onFinal;
  const onStartRef = React.useRef(onRecordingStart);
  onStartRef.current = onRecordingStart;
  // Read by the cap timer, which outlives the render that armed it.
  const rollOverRef = React.useRef(rollOverAtCap);
  rollOverRef.current = rollOverAtCap;
  const endAfterPauseRef = React.useRef(endAfterPauseMs);
  const queryClient = useQueryClient();
  endAfterPauseRef.current = endAfterPauseMs;

  // Load the model before the first tap rather than during it. `ActPill` mounts this hook
  // app-wide, so in practice this runs shortly after launch — which is the whole point: the cost
  // is real either way, and the only question is whether it lands on idle time or on the front of
  // your first sentence. Deferred behind `runAfterInteractions` so it can't stretch launch, and
  // gated on `enabled` so a user with voice off never pays the memory for a model they won't use.
  React.useEffect(() => {
    if (!enabled || supported !== true || !engine.prewarm) return;
    const task = InteractionManager.runAfterInteractions(() => {
      void engine.prewarm?.();
    });
    return () => task.cancel();
  }, [enabled, supported, engine]);

  React.useEffect(() => {
    let alive = true;
    void (async () => {
      // Selected engine usable? (Whisper → its model is downloaded; Apple → device supports it.)
      const okSelected = await resolvedEngine.isAvailable();
      if (!alive) return;
      if (okSelected) {
        setEngine(resolvedEngine);
        setSupported(true);
        setError(null);
        return;
      }
      if (Platform.OS === 'android' && resolvedEngine.id === ANDROID_PARAKEET_MODEL_ID) {
        setEngine(resolvedEngine);
        setSupported(false);
        setError('Download Parakeet in Voice settings, or select system recognition.');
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
  }, [resolvedEngine, androidModels.revision]);

  const clearTimers = React.useCallback(() => {
    if (maxTimer.current) clearTimeout(maxTimer.current);
    maxTimer.current = null;
  }, []);

  // Every way a capture can end funnels through here, so the toggle always lands back on "idle" —
  // including the ends the user didn't ask for (engine final, recognizer error, the MAX_MS cap).
  // Without this an errored session would leave activeRef set and the next tap would try to stop a
  // capture that isn't running.
  const finish = React.useCallback(() => {
    activeRef.current = false;
    recordingRef.current = false;
    stoppingRef.current = false;
    setRecording(false);
    setOpening(false);
    setStopping(false);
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
    // native "model not found" error if the mic is tapped before the Apple fallback resolves).
    // Both pre-flight bailouts finish() so the toggle falls back to idle — otherwise the tap that
    // raised the alert would leave it "listening" and the next tap would cancel instead of retry.
    if (!(await engine.isAvailable())) {
      finish();
      setError(
        'Voice recognition is not ready — download a model in Settings, or select system recognition.'
      );
      return;
    }
    const granted = await engine.requestPermissions();
    if (!granted) {
      finish();
      setError('Microphone / speech permission is off — enable it in Settings.');
      return;
    }
    if (!activeRef.current) return; // stopped before the mic could open (a fast double tap)

    committedRef.current = false;
    lastPartialRef.current = '';
    // `recordingRef` claims the capture immediately (toggle() and the re-checks after each await
    // below read it, and a second tap must not open a second mic). The *visible* `recording` flag
    // deliberately does NOT flip here — see below.
    recordingRef.current = true;
    setOpening(true);
    setPartial('');
    onStartRef.current?.(); // barge-in: silence Lucid before we listen
    try {
      // Tear down any lingering session first — a prior capture (or one left running before a JS
      // reload) keeps the native recognizer/context alive, and starting again throws
      // "already capturing". A short settle lets the native teardown finish before we re-open.
      // Only paid when there was actually something to tear down: on the common path (no prior
      // capture this session) it is 120ms of the user's first word for no reason.
      await engine.abort();
      if (openedOnceRef.current) await new Promise((r) => setTimeout(r, 120));
      openedOnceRef.current = true;
      if (!activeRef.current) {
        // Released during teardown → don't open the mic at all.
        finish();
        void engine.abort();
        return;
      }
      await engine.start({
        // Your project, milestone and organization names too, read from the cache as the mic opens.
        contextualStrings: spokenVocabulary(
          (['projects', 'milestones', 'organizations'] as const).flatMap((key) =>
            (queryClient.getQueryData<{ name: string }[]>([key]) ?? []).map((t) => t.name)
          )
        ),
        endAfterPauseMs: endAfterPauseRef.current,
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
          if (engine.id === ANDROID_PARAKEET_MODEL_ID) setError(m);
          if (__DEV__) console.warn('[voice] capture error:', m);
        },
      });
      // Only now is the mic tap actually installed. Flipping `recording` at the top of this
      // function (which is what it used to do) told the user we were listening while the model
      // was still loading — and audio spoken before the tap exists is not buffered, it is never
      // captured at all, so the front of the first utterance simply vanished. The optimistic flip
      // is right for *stopping* (see endCapture: the UI must not wait on engine.stop()), but on
      // the way in it is a lie. `openedOnceRef`/prewarm keep this window short; honesty covers
      // the rest.
      setOpening(false);
      setRecording(true);
      maxTimer.current = setTimeout(() => {
        // Read before commit(): commit → finish() clears activeRef, so afterwards there's
        // no way to tell a live session from one the user had already closed.
        const rolling = rollOverRef.current && activeRef.current;
        commit(lastPartialRef.current);
        void engine.abort();
        if (rolling) {
          // The cap is a segment boundary, not the end of the thought. commit() has
          // already cleared recordingRef and committedRef via finish(), which is exactly
          // what startCapture needs to open the next one — it re-arms committedRef itself.
          activeRef.current = true;
          void startCaptureRef.current();
        }
      }, MAX_MS);
      if (!activeRef.current) {
        // Released while engine.start() was still resolving → end the capture we just opened.
        void endCaptureRef.current();
      }
    } catch (e) {
      finish();
      setError(e instanceof Error ? e.message : 'Could not start recording');
    }
  }, [engine, finish, commit, queryClient]);

  // startCapture's cap timer re-enters startCapture; the ref breaks the closure cycle, the
  // same way endCaptureRef does below.
  const startCaptureRef = React.useRef(startCapture);
  startCaptureRef.current = startCapture;

  // Stop capturing and commit. `engine.stop()` commits the transcript (Whisper transcribes the
  // buffered tail then fires onFinal; Apple stops the session → async final). If the engine produced
  // nothing to commit, fall back to the last interim we saw so a turn is never silently dropped.
  const endCapture = React.useCallback(async () => {
    activeRef.current = false;
    clearTimers();
    if (!recordingRef.current) {
      // Stopped before the capture actually opened — make sure nothing lingers.
      void engine.abort();
      finish();
      return;
    }
    // Drop out of the recording UI NOW, before the await. `engine.stop()` takes about a second on
    // Whisper — it has to let the in-flight inference slice unwind and restore the audio session —
    // and waiting on it to flip the UI is what made the tap feel dead enough to tap twice. Nothing
    // is lost by not waiting: the transcript we commit is the last streamed partial, which we
    // already hold. `stopping` covers the gap so a stray tap can't open a new capture on top of
    // the one still tearing down.
    recordingRef.current = false;
    stoppingRef.current = true;
    setRecording(false);
    setStopping(true);
    // Bounded, because `stopping` is now the only thing gating the mic: an engine that never
    // returns from stop() would leave the button permanently inert. We already hold the transcript,
    // so giving up on the teardown costs nothing but a possible trailing word.
    await Promise.race([
      engine.stop().catch(() => {}),
      new Promise((r) => setTimeout(r, SETTLE_MAX_MS)),
    ]);
    if (!committedRef.current) commit(lastPartialRef.current);
    // commit() finishes for us, but it early-returns if the engine's own onFinal already committed
    // during the await — so clear the teardown state unconditionally. finish() is idempotent.
    finish();
  }, [engine, clearTimers, commit, finish]);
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

  // The waveform. Idle → open a capture; listening → end it and commit. `activeRef` (not the
  // `recording` state) is what's tested, so a tap that lands while the mic is still opening stops
  // that pending capture instead of being swallowed. Committing does NOT close the session: the
  // transcript is sent, Lucid answers, and the waveform is still there to talk into again.
  const toggle = React.useCallback(() => {
    // Mid-teardown: the capture is already over and the transcript is on its way. Starting a new
    // one here would race engine.start() against the stop that's still unwinding.
    if (stoppingRef.current) return;
    if (activeRef.current) {
      void endCapture();
      return;
    }
    activeRef.current = true;
    void startCapture();
  }, [startCapture, endCapture]);

  // The mic button: enter the session and start listening in one tap.
  const openSession = React.useCallback(() => {
    setOpen(true);
    if (stoppingRef.current || activeRef.current) return;
    activeRef.current = true;
    void startCapture();
  }, [startCapture]);

  // Leave voice mode. Discards rather than commits — closing is "I'm done", not "send this".
  const closeSession = React.useCallback(() => {
    setOpen(false);
    cancel();
  }, [cancel]);

  React.useEffect(() => {
    if (Platform.OS !== 'android') return;
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        setOpen(false);
        cancel();
      }
    });
    return () => subscription.remove();
  }, [cancel]);

  // Voice mode switched off in Settings → tear the whole session down, not just the capture. The
  // session outlives an individual utterance now, so cancelling alone would leave the composer
  // stuck as a waveform with no way back to the field.
  React.useEffect(() => {
    if (enabled) return;
    setOpen(false);
    if (recordingRef.current) cancel();
  }, [enabled, cancel]);
  // On unmount / engine switch: stop the mic and, if nothing else is using this engine, release
  // its heavy resources (a loaded CoreML model). No-op for the Apple engine.
  //
  // The refcount is the load-bearing part. `resolveSttEngine` hands every caller the SAME engine
  // instance, so an unconditional dispose here means any one component unmounting releases the
  // model that every other mounted composer is still pointing at — and the inline task composer
  // mounts and unmounts on every tap. The last consumer out owns the teardown.
  React.useEffect(() => {
    engineConsumers.set(engine, (engineConsumers.get(engine) ?? 0) + 1);
    return () => {
      clearTimers();
      void engine.abort();
      const left = (engineConsumers.get(engine) ?? 1) - 1;
      engineConsumers.set(engine, left);
      if (left <= 0) void engine.dispose?.();
    };
  }, [engine, clearTimers]);

  const tier: 'Basic' | 'Advanced' = engine.id === 'apple' ? 'Basic' : 'Advanced';

  return {
    supported,
    recording,
    opening,
    stopping,
    open,
    partial,
    error,
    openSession,
    closeSession,
    toggle,
    cancel,
    tier,
  };
}
