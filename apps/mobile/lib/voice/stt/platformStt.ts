import { Platform } from 'react-native';
import type {
  ExpoSpeechRecognitionResultEvent,
  ExpoSpeechRecognitionErrorEvent,
} from 'expo-speech-recognition';
import type { SttEngine, SttStartOptions } from '../types';

/**
 * The default STT engine (#289): whichever recogniser the PLATFORM ships, driven through
 * jamsch's `expo-speech-recognition`. `SFSpeechRecognizer` on iOS, `android.speech.
 * SpeechRecognizer` on Android (Google's on nearly every phone, Samsung's on some).
 *
 * It was called `AppleStt` for a year and the name did real damage: Android shipped with no
 * speech recognition at all on the reading that this file was iOS-only. Nothing in it touches
 * an Apple API. The library exposes both platforms behind one Web-Speech-shaped surface, and
 * the only differences are the three start options below.
 *
 * `id` still reads `'apple'`, deliberately. It is not the persisted selection (that is
 * `sttModelId` in the env store, and `null` means "this engine"), but `useVoiceInput` matches
 * on it to label the tier Basic vs Advanced, so changing it would relabel Android's recogniser
 * "Advanced", a worse lie than a stale constant. See `types.ts` for what `id` is for.
 *
 * The native module is loaded LAZILY (dynamic import inside methods), never at file load. This
 * file is pulled in at app start by the engine registry, and eagerly importing a native module
 * that isn't linked into the running binary crashes the whole screen with
 * `new NativeEventEmitter(null)`. Loading it only when voice is actually used means the app runs
 * fine — voice just reports unavailable — on a build that hasn't been rebuilt with the module.
 */
type SpeechModule = (typeof import('expo-speech-recognition'))['ExpoSpeechRecognitionModule'];
async function getModule(): Promise<SpeechModule> {
  return (await import('expo-speech-recognition')).ExpoSpeechRecognitionModule;
}

/**
 * Android error codes that mean "this device cannot do it OFFLINE", as opposed to "recognition
 * failed". Each one is survivable by re-running the same request over the network, which is what
 * every other Android app does. See the retry in `onEnd`.
 *
 * `language-not-supported` is the common one and it is not what it sounds like: Android reports
 * it when the on-device recogniser exists but the language pack for the locale has never been
 * downloaded, which is the state a phone is in until something asks for it.
 */
const OFFLINE_UNAVAILABLE = new Set(['language-not-supported', 'service-not-allowed', 'client']);

/** How long to let the failed session tear down before re-opening. The recogniser is destroyed
 *  inside the callback that emits `end`, and starting again on top of that throws "busy". */
const RETRY_DELAY_MS = 150;

export class PlatformStt implements SttEngine {
  readonly id = 'apple';
  readonly label = Platform.OS === 'ios' ? 'Apple (on-device)' : 'Android (built in)';
  readonly supportsPartials = true;

  private subs: { remove: () => void }[] = [];
  private pauseTimer: ReturnType<typeof setTimeout> | undefined;
  private finalSent = false;
  // Continuous mode finalizes a segment on each pause but keeps listening; accumulate those so the
  // whole hold reads as one turn. `interim` is the in-progress (not-yet-final) tail.
  private finalized = '';
  private interim = '';
  /** The options this capture was started with, so the network retry can re-launch it unchanged. */
  private opts: SttStartOptions | null = null;
  /** Android only: the on-device request failed in a way the network can survive, and the `end`
   *  that follows the error should re-launch rather than commit. */
  private retryOverNetwork = false;
  /** One fallback per capture. Without this a recogniser that refuses both paths would loop. */
  private triedNetwork = false;
  /** This phone said it could recognise offline and then refused to. Remembered for the life of
   *  the process (the engine is a singleton) so only the FIRST capture pays the failed attempt and
   *  its 150ms restart, instead of every one. A relaunch probes again, which is what makes an
   *  offline pack installed later take effect without any bookkeeping of our own. */
  private onDeviceRefused = false;
  /** `stop()`/`abort()` has been called. Separate from `finalSent` because a pending retry has to
   *  be cancelled by a stop that will never produce a final: the recogniser is already destroyed,
   *  so `mod.stop()` emits no `end` and nothing else would clear the timer. Without this, releasing
   *  the mic during the retry window re-opened it a moment later, with no UI saying so. */
  private closing = false;

  async isAvailable(): Promise<boolean> {
    try {
      const mod = await getModule();
      // iOS is on-device or nothing (see `requiresOnDeviceRecognition` below), so that is the
      // question to ask there. On Android the on-device recogniser is a bonus rather than a
      // requirement, and asking for it here would report "voice unavailable" on every phone
      // without an offline language pack, which is most of them out of the box.
      return Platform.OS === 'ios'
        ? mod.supportsOnDeviceRecognition()
        : mod.isRecognitionAvailable();
    } catch {
      return false; // module not linked (needs a native rebuild) → voice unavailable, no crash
    }
  }

  async requestPermissions(): Promise<boolean> {
    try {
      const res = await (await getModule()).requestPermissionsAsync();
      return !!res.granted;
    } catch {
      return false;
    }
  }

  /** Everything heard so far this turn: finalized segments + the in-progress tail. */
  private running(): string {
    return `${this.finalized} ${this.interim}`.replace(/\s+/g, ' ').trim();
  }

  /**
   * Open the recogniser.
   *
   * `requiresOnDeviceRecognition: true` is deliberate on iOS — it's what makes this private,
   * offline, and free (without it SFSpeechRecognizer can route audio to Apple's servers). Chosen
   * over `expo-speech-transcriber` for v1; see the #289 decision log.
   *
   * On Android the same flag is a preference, not a guarantee: it is only honoured when the phone
   * has both the on-device recogniser and the locale's language pack, and a phone missing either
   * fails the whole request rather than falling back. So it is asked for when the device claims
   * support and dropped the moment that turns out to be untrue.
   */
  private async launch(onDevice: boolean): Promise<void> {
    const mod = await getModule();
    const opts = this.opts;
    if (!opts) return;
    mod.start({
      lang: opts.lang ?? 'en-US',
      interimResults: true,
      // Continuous: a pause never ends the turn — only the user releasing the mic does (press-and-
      // hold). Safe now because the mic is live ONLY while held, so it can't hear a spoken reply and
      // loop the way it did when it was left hot (the reason single-utterance was used before).
      // Android reaches this two different ways (a segmented session on 13+, very long silence
      // timeouts below that), so it holds there too.
      continuous: true,
      requiresOnDeviceRecognition: onDevice,
      // Android honours this from API 33 and only alongside on-device recognition; asking for it
      // anyway costs nothing and is simply ignored where it can't apply.
      addsPunctuation: true,
      // Apple's `contextualStrings`; Android's `EXTRA_BIASING_STRINGS` from API 33.
      contextualStrings: opts.contextualStrings,
    });
  }

  async start(opts: SttStartOptions): Promise<void> {
    const mod = await getModule();
    this.cleanup();
    this.finalSent = false;
    this.finalized = '';
    this.interim = '';
    this.opts = opts;
    this.retryOverNetwork = false;
    this.triedNetwork = false;
    this.closing = false;

    // Sync call, and it throws on a build without the module, but `start()` is only reached
    // after `isAvailable()` has already loaded it, so a throw here is a real failure worth
    // surfacing rather than something to swallow.
    const onDevice =
      Platform.OS === 'ios' || (!this.onDeviceRefused && mod.supportsOnDeviceRecognition());

    const onResult = (e: ExpoSpeechRecognitionResultEvent) => {
      if (this.finalSent) return;
      const transcript = e.results?.[0]?.transcript ?? '';
      if (e.isFinal) {
        // A finalized segment. In continuous mode the recognizer keeps listening, so accumulate it
        // rather than end the turn — end-of-turn is the user releasing the mic, not a pause.
        this.finalized = `${this.finalized} ${transcript}`.replace(/\s+/g, ' ').trim();
        this.interim = '';
      } else {
        this.interim = transcript;
      }
      opts.onPartial?.(this.running());
      // Hands-free: nobody releases a mic, so a pause after some words is the end of the turn.
      if (opts.endAfterPauseMs && this.running()) {
        clearTimeout(this.pauseTimer);
        this.pauseTimer = setTimeout(() => {
          if (!this.finalSent && !this.closing) void this.stop();
        }, opts.endAfterPauseMs);
      }
    };
    const onError = (e: ExpoSpeechRecognitionErrorEvent) => {
      // Expected during a capture — a silent stretch (no-speech) or stopped mid-recognition
      // (aborted). Never surface these; they'd just be a nuisance alert.
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      // The offline request the device said it could serve, refused. Don't report it and don't
      // end the turn: `end` follows every error, and it re-launches over the network from there.
      // Anything already finalized survives, so the retry costs the pause and not the words.
      if (Platform.OS === 'android' && !this.triedNetwork && OFFLINE_UNAVAILABLE.has(e.error)) {
        this.retryOverNetwork = true;
        this.onDeviceRefused = true;
        return;
      }
      opts.onError?.(e.message || e.error || 'speech recognition error');
    };
    // `end` fires when the session stops (our stop(), the OS, or an error's teardown). Commit
    // whatever we accumulated, unless this end is the one an offline failure just caused.
    const onEnd = () => {
      if (this.retryOverNetwork) {
        this.retryOverNetwork = false;
        this.triedNetwork = true;
        setTimeout(() => {
          // The user may have released the mic while we were tearing down.
          if (!this.finalSent && !this.closing) void this.launch(false);
        }, RETRY_DELAY_MS);
        return;
      }
      if (!this.finalSent) {
        this.finalSent = true;
        opts.onFinal(this.running());
      }
      this.cleanup();
    };

    this.subs.push(mod.addListener('result', onResult));
    this.subs.push(mod.addListener('error', onError));
    this.subs.push(mod.addListener('end', onEnd));

    await this.launch(onDevice);
  }

  async stop(): Promise<void> {
    clearTimeout(this.pauseTimer);
    this.closing = true;
    const pendingRetry = this.retryOverNetwork;
    this.retryOverNetwork = false;
    // Released inside the retry window. The recogniser is already destroyed (the offline failure
    // tore it down and we were about to re-open), so `mod.stop()` emits no `end` and nothing would
    // ever commit. `useVoiceInput` would sit on "Transcribing…" for its whole four-second settle
    // and then commit the last partial anyway, so commit it now.
    if (pendingRetry && !this.finalSent) {
      this.finalSent = true;
      this.opts?.onFinal(this.running());
      this.cleanup();
      return;
    }
    try {
      (await getModule()).stop();
    } catch {
      // already stopped / not linked
    }
  }

  async abort(): Promise<void> {
    this.finalSent = true; // suppress a late final from committing after a discard
    this.closing = true;
    this.retryOverNetwork = false; // …and a pending network retry from re-opening the mic
    try {
      (await getModule()).abort();
    } catch {
      // already stopped / not linked
    }
    this.cleanup();
  }

  private cleanup(): void {
    clearTimeout(this.pauseTimer);
    for (const s of this.subs) s.remove();
    this.subs = [];
  }
}
