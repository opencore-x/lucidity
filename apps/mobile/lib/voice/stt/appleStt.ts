import {
  ExpoSpeechRecognitionModule,
  type ExpoSpeechRecognitionResultEvent,
  type ExpoSpeechRecognitionErrorEvent,
} from 'expo-speech-recognition';
import type { SttEngine, SttStartOptions } from '../types';

/**
 * The default STT engine (#289): Apple on-device recognition via jamsch's
 * `expo-speech-recognition` (SFSpeechRecognizer).
 *
 * Chosen over `expo-speech-transcriber` (iOS-26 SpeechAnalyzer) for v1 because it's the
 * mature, well-documented, iOS-13+ package and exposes `contextualStrings` for jargon
 * biasing — and since we're NOT benchmarking accuracy (Apple is just the free default;
 * on-device Whisper #296 is the real jargon answer), the lower-integration-risk package wins.
 * Swapping to SpeechAnalyzer later is a new impl behind this same interface. See the #289
 * decision log.
 *
 * `requiresOnDeviceRecognition: true` is deliberate and non-negotiable — it's what makes this
 * private, offline, and free. Without it SFSpeechRecognizer can route audio to Apple's servers.
 */
export class AppleStt implements SttEngine {
  readonly id = 'apple';
  readonly label = 'Apple (on-device)';
  readonly supportsPartials = true;

  private subs: { remove: () => void }[] = [];
  private finalSent = false;
  private lastTranscript = '';

  async isAvailable(): Promise<boolean> {
    try {
      return ExpoSpeechRecognitionModule.supportsOnDeviceRecognition();
    } catch {
      return false;
    }
  }

  async requestPermissions(): Promise<boolean> {
    try {
      const res = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      return !!res.granted;
    } catch {
      return false;
    }
  }

  async start(opts: SttStartOptions): Promise<void> {
    this.cleanup();
    this.finalSent = false;
    this.lastTranscript = '';

    const onResult = (e: ExpoSpeechRecognitionResultEvent) => {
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
    // stop with no speech (or a truncation) can end without one — so commit the last thing we
    // heard rather than silently dropping the turn.
    const onEnd = () => {
      if (!this.finalSent && this.lastTranscript) {
        this.finalSent = true;
        opts.onFinal(this.lastTranscript);
      }
      this.cleanup();
    };

    this.subs.push(ExpoSpeechRecognitionModule.addListener('result', onResult));
    this.subs.push(ExpoSpeechRecognitionModule.addListener('error', onError));
    this.subs.push(ExpoSpeechRecognitionModule.addListener('end', onEnd));

    ExpoSpeechRecognitionModule.start({
      lang: opts.lang ?? 'en-US',
      interimResults: true,
      // Keep listening across natural pauses until the user taps stop (tap-to-toggle UX),
      // rather than the recognizer deciding the turn ended on the first silence.
      continuous: true,
      requiresOnDeviceRecognition: true,
      addsPunctuation: true,
      contextualStrings: opts.contextualStrings,
    });
  }

  async stop(): Promise<void> {
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      // already stopped
    }
  }

  async abort(): Promise<void> {
    this.finalSent = true; // suppress a late final from committing after a discard
    try {
      ExpoSpeechRecognitionModule.abort();
    } catch {
      // already stopped
    }
    this.cleanup();
  }

  private cleanup(): void {
    for (const s of this.subs) s.remove();
    this.subs = [];
  }
}
