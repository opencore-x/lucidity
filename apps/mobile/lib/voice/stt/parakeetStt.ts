import type { SttEngine, SttStartOptions } from '../types';

/**
 * On-device streaming STT via Parakeet EOU 120M, running through FluidAudio (Apache-2.0).
 * Replaces the `whisper.rn` engine.
 *
 * Measured on an iPhone 14 Pro during the #351 spike (deleted once it had served its purpose;
 * `git checkout 49398e7 -- spikes/parakeet-stt` brings it back): ~430 ms to the
 * first partial, ~300 ms cadence after that, **zero retractions** across 200+ partials, and a
 * 4 MB memory delta. Whisper's chunked model could not stream like this — it transcribed on
 * stop — so the composer's live `partial` finally reflects speech as it happens rather than
 * after it. Those numbers are this model on this phone, not a published figure or a bigger
 * Parakeet: an earlier integration shipped Unified 0.6B, which the spike never ran and which
 * turned out not to load on an A16 at all.
 *
 * TWO BEHAVIOURAL DIFFERENCES FROM WhisperStt, both deliberate:
 *
 * 1. **The turn can end itself.** The model's end-of-utterance head commits the utterance
 *    without a second tap. `useVoiceInput` already treats an engine-fired `onFinal` as
 *    authoritative and resets its state machine, so this needs no hook change — but it does mean
 *    the native side MUST close the mic when it endpoints, because nothing calls `stop()` for us.
 * 2. **`contextualStrings` is ignored.** Whisper accepted an `initial_prompt` to bias toward our
 *    jargon; the streaming Parakeets have no equivalent, and FluidAudio's custom-vocabulary
 *    rescoring is architecturally tied to its sliding-window TDT path, not to any streaming
 *    manager. Our vocabulary therefore rides on the model's raw accuracy for now — see the task
 *    for the two-stage design that would fix it.
 *
 * The native module is imported LAZILY. `requireNativeModule` throws when the binary hasn't been
 * rebuilt with the module linked in, and an app that crashes on import is much worse than one
 * that reports "voice unavailable" and falls back to Apple's recognizer.
 */

type NativeParakeet = typeof import('@/modules/parakeet-stt').default;
/** Derived rather than imported from `expo-modules-core`, which isn't a direct dependency here. */
type EventSubscription = ReturnType<NativeParakeet['addListener']>;

/** How long a gap in *decoded speech* ends the turn. Measured on the model's own output rather
 *  than on loudness, so a noisy room can't hold it open. Four seconds is deliberately roomy: it
 *  survives stopping to think mid-thought, which the 1280 ms the model's EOU head defaults to
 *  did not. */
const PAUSE_MS = 4000;
const ENDPOINTING = true;

export class ParakeetStt implements SttEngine {
  readonly id = 'parakeet-unified';
  readonly label = 'Parakeet (on-device)';
  readonly supportsPartials = true;

  private native: NativeParakeet | null = null;
  private subscriptions: EventSubscription[] = [];
  private opts: SttStartOptions | null = null;
  private committed = false;
  /** A start already in flight. The native side refuses a concurrent capture on its own, so this
   *  is not what keeps the app alive — it stops a second tap re-running `prepare()` (a ~430 MB
   *  download when cold) and tearing down the listeners the first start is still wiring up. */
  private starting: Promise<void> | null = null;
  /** The in-flight (or settled) model load. Shared with `start()` so a tap landing mid-prewarm
   *  waits on the load already running instead of kicking off a second one. Held even on failure,
   *  so `start()` re-runs `prepare()` itself and surfaces the error properly rather than
   *  inheriting a swallowed one. */
  private warming: Promise<boolean> | null = null;

  private async load(): Promise<NativeParakeet | null> {
    if (this.native) return this.native;
    try {
      const mod = await import('@/modules/parakeet-stt');
      this.native = mod.default;
      return this.native;
    } catch {
      return null; // not linked into this binary
    }
  }

  async isAvailable(): Promise<boolean> {
    return (await this.load()) !== null;
  }

  /** Reuse the grant expo-speech-recognition already requests — its config plugin owns
   *  NSMicrophoneUsageDescription and the OS permission is the same one. */
  async requestPermissions(): Promise<boolean> {
    try {
      const { ExpoSpeechRecognitionModule } = await import('expo-speech-recognition');
      const res = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      return !!res.granted;
    } catch {
      return false;
    }
  }

  async start(opts: SttStartOptions): Promise<void> {
    if (this.starting) return this.starting;
    this.starting = this.runStart(opts).finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async runStart(opts: SttStartOptions): Promise<void> {
    const native = await this.load();
    if (!native) throw new Error('Parakeet voice needs a native rebuild.');

    this.opts = opts;
    this.committed = false;
    this.clearSubscriptions();

    this.subscriptions.push(
      native.addListener('onPartial', ({ text }) => {
        if (text) opts.onPartial?.(text);
      }),
      native.addListener('onFinal', ({ text }) => {
        // Fires both for an explicit stop() and for silence endpointing. Guarded because the
        // engine committing and the user tapping can race, and a double commit would send the
        // same utterance to Lucid twice.
        if (this.committed) return;
        this.committed = true;
        opts.onFinal(text ?? '');
      }),
      native.addListener('onError', ({ message }) => {
        opts.onError?.(message);
      })
    );

    // Downloads on first use (~430 MB) and loads into CoreML; a no-op once warm. If a prewarm is
    // already running this waits on it rather than starting a second load. On a prewarm failure
    // we deliberately fall through to `prepare()` again so the error surfaces here, where the
    // caller has UI for it, instead of being swallowed by the background warm.
    if (!(await this.prewarm())) await native.prepare();
    // A caller that wants a short turn (Act's one-line commands) sets its own pause.
    await native.start({ endpointing: ENDPOINTING, pauseMs: opts.endAfterPauseMs ?? PAUSE_MS });
  }

  /** Load the model ahead of the first tap. See `SttEngine.prewarm`. */
  async prewarm(): Promise<boolean> {
    if (!this.warming) {
      this.warming = (async () => {
        const native = await this.load();
        if (!native) return false;
        const t0 = Date.now();
        try {
          await native.prepare();
          if (__DEV__) console.log(`[voice] parakeet prewarm ${Date.now() - t0}ms`);
          return true;
        } catch (e) {
          // Never throws: `start()` retries and owns the error reporting.
          if (__DEV__) console.warn('[voice] parakeet prewarm failed:', e);
          return false;
        }
      })();
    }
    return this.warming;
  }

  /** End the capture and commit — the user's second mic tap. */
  async stop(): Promise<void> {
    const native = await this.load();
    try {
      await native?.stop();
    } catch {
      // already stopped
    }
    this.clearSubscriptions();
  }

  /** End the capture WITHOUT committing (barge-in / voice mode off). */
  async abort(): Promise<void> {
    const native = await this.load();
    this.committed = true; // suppress a final that's already in flight
    try {
      await native?.abort();
    } catch {
      // already stopped
    }
    this.clearSubscriptions();
  }

  /** Release the models when voice mode closes. */
  async dispose(): Promise<void> {
    await this.abort();
    // Drop the cached load BEFORE releasing it. `warming` is what `start()` consults to decide
    // whether it still needs to call `prepare()`, so a settled `true` outliving the manager it
    // describes means the next capture skips the load and dies on the native `notPrepared` guard
    // with "The speech model has not finished loading" — a permanent failure until relaunch, from
    // a component merely unmounting. Clearing it costs the ~9s reload on next use, which is the
    // honest price of having released the model.
    this.warming = null;
    const native = await this.load();
    try {
      await native?.dispose();
    } catch {
      // already released
    }
  }

  private clearSubscriptions(): void {
    for (const sub of this.subscriptions) sub.remove();
    this.subscriptions = [];
    this.opts = null;
  }
}
