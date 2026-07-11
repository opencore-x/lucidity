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
  private lastTranscript = '';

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

  async start(opts: SttStartOptions): Promise<void> {
    const mod = await getModule();
    this.cleanup();
    this.finalSent = false;
    this.lastTranscript = '';

    const onResult = (e: ExpoSpeechRecognitionResultEvent) => {
      // Once we've committed a final, ignore everything until the next start(). Without this a
      // trailing result (or, in continuous mode, the recognizer hearing the spoken reply) would
      // commit again — the TTS→STT echo loop.
      if (this.finalSent) return;
      const transcript = e.results?.[0]?.transcript ?? '';
      this.lastTranscript = transcript;
      if (e.isFinal) {
        this.finalSent = true;
        opts.onFinal(transcript);
      } else {
        opts.onPartial?.(transcript);
      }
    };
    const onError = (e: ExpoSpeechRecognitionErrorEvent) => {
      opts.onError?.(e.message || e.error || 'speech recognition error');
    };
    // `end` fires when the session stops. On iOS the final result normally lands first, but a
    // stop with no speech can end without one — commit the last thing we heard rather than drop it.
    const onEnd = () => {
      if (!this.finalSent && this.lastTranscript) {
        this.finalSent = true;
        opts.onFinal(this.lastTranscript);
      }
      this.cleanup();
    };

    this.subs.push(mod.addListener('result', onResult));
    this.subs.push(mod.addListener('error', onError));
    this.subs.push(mod.addListener('end', onEnd));

    mod.start({
      lang: opts.lang ?? 'en-US',
      interimResults: true,
      // Single-utterance: the recognizer ends after you stop speaking and fires one final, so the
      // mic closes on its own before the reply is spoken. Continuous mode kept the mic hot while
      // Lucid talked back, which fed the TTS into the recognizer — an endless self-conversation.
      // (Tap-to-stop still works: stop() ends the session and commits the last transcript.)
      continuous: false,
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
