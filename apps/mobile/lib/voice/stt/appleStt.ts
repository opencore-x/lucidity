import type {
  ExpoSpeechRecognitionResultEvent,
  ExpoSpeechRecognitionErrorEvent,
} from 'expo-speech-recognition';
import type { SttEngine, SttStartOptions } from '../types';

/**
 * The default STT engine (#289): Apple on-device recognition via jamsch's
 * `expo-speech-recognition` (SFSpeechRecognizer).
 *
 * The native module is loaded LAZILY (dynamic import inside methods), never at file load. This
 * file is pulled in at app start by the engine registry, and eagerly importing a native module
 * that isn't linked into the running binary crashes the whole screen with
 * `new NativeEventEmitter(null)`. Loading it only when voice is actually used means the app runs
 * fine — voice just reports unavailable — on a build that hasn't been rebuilt with the module.
 *
 * `requiresOnDeviceRecognition: true` is deliberate — it's what makes this private, offline, and
 * free (without it SFSpeechRecognizer can route audio to Apple's servers). Chosen over
 * `expo-speech-transcriber` for v1; see the #289 decision log.
 */
type SpeechModule = (typeof import('expo-speech-recognition'))['ExpoSpeechRecognitionModule'];
async function getModule(): Promise<SpeechModule> {
  return (await import('expo-speech-recognition')).ExpoSpeechRecognitionModule;
}

export class AppleStt implements SttEngine {
  readonly id = 'apple';
  readonly label = 'Apple (on-device)';
  readonly supportsPartials = true;

  private subs: { remove: () => void }[] = [];
  private finalSent = false;
  // Continuous mode finalizes a segment on each pause but keeps listening; accumulate those so the
  // whole hold reads as one turn. `interim` is the in-progress (not-yet-final) tail.
  private finalized = '';
  private interim = '';

  async isAvailable(): Promise<boolean> {
    try {
      return (await getModule()).supportsOnDeviceRecognition();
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

  async start(opts: SttStartOptions): Promise<void> {
    const mod = await getModule();
    this.cleanup();
    this.finalSent = false;
    this.finalized = '';
    this.interim = '';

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
    };
    const onError = (e: ExpoSpeechRecognitionErrorEvent) => {
      // Expected during press-and-hold — held silently (no-speech) or released mid-recognition
      // (aborted). Never surface these; they'd just be a nuisance alert.
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      opts.onError?.(e.message || e.error || 'speech recognition error');
    };
    // `end` fires when the session stops (our stop(), or the OS). Commit whatever we accumulated.
    const onEnd = () => {
      if (!this.finalSent) {
        this.finalSent = true;
        opts.onFinal(this.running());
      }
      this.cleanup();
    };

    this.subs.push(mod.addListener('result', onResult));
    this.subs.push(mod.addListener('error', onError));
    this.subs.push(mod.addListener('end', onEnd));

    mod.start({
      lang: opts.lang ?? 'en-US',
      interimResults: true,
      // Continuous: a pause never ends the turn — only the user releasing the mic does (press-and-
      // hold). Safe now because the mic is live ONLY while held, so it can't hear a spoken reply and
      // loop the way it did when it was left hot (the reason single-utterance was used before).
      continuous: true,
      requiresOnDeviceRecognition: true,
      addsPunctuation: true,
      contextualStrings: opts.contextualStrings,
    });
  }

  async stop(): Promise<void> {
    try {
      (await getModule()).stop();
    } catch {
      // already stopped / not linked
    }
  }

  async abort(): Promise<void> {
    this.finalSent = true; // suppress a late final from committing after a discard
    try {
      (await getModule()).abort();
    } catch {
      // already stopped / not linked
    }
    this.cleanup();
  }

  private cleanup(): void {
    for (const s of this.subs) s.remove();
    this.subs = [];
  }
}
