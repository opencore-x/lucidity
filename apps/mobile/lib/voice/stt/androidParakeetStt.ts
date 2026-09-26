import type { SttEngine, SttStartOptions } from '../types';
import type { ParakeetSttAndroidModuleEvents } from '@/modules/parakeet-stt-android/src/ParakeetSttAndroid.types';

export const ANDROID_PARAKEET_MODEL_ID = 'parakeet-eou-android';
type Subscription = { remove(): void };
export interface AndroidParakeetNative {
  isInstalled(): Promise<boolean>;
  prepare(): Promise<void>;
  start(sessionId: number, pauseMs: number): Promise<void>;
  stop(): Promise<string>;
  abort(): Promise<void>;
  dispose(): Promise<void>;
  addListener<K extends keyof ParakeetSttAndroidModuleEvents>(
    event: K,
    listener: ParakeetSttAndroidModuleEvents[K]
  ): Subscription;
}

async function loadNative(): Promise<AndroidParakeetNative | null> {
  try {
    return (await import('@/modules/parakeet-stt-android')).default;
  } catch {
    return null;
  }
}
async function requestMicrophone(): Promise<boolean> {
  const { PermissionsAndroid } = await import('react-native');
  return (
    (await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO)) ===
    PermissionsAndroid.RESULTS.GRANTED
  );
}

/** Android EOU through the existing SDK's recognizer. No network fallback or implicit install. */
export class AndroidParakeetStt implements SttEngine {
  readonly id = ANDROID_PARAKEET_MODEL_ID;
  readonly label = 'Parakeet (experimental, on-device)';
  readonly supportsPartials = true;
  private native: AndroidParakeetNative | null = null;
  private sequence = 0;
  private subscriptions: Subscription[] = [];
  private opts: SttStartOptions | null = null;
  private starting: Promise<void> | null = null;
  private warming: Promise<boolean> | null = null;
  private committed = true;

  constructor(
    private readonly loader = loadNative,
    private readonly permission = requestMicrophone
  ) {}

  private async load() {
    return this.native ?? (this.native = await this.loader());
  }
  async isAvailable(): Promise<boolean> {
    try {
      return (await (await this.load())?.isInstalled()) ?? false;
    } catch {
      return false;
    }
  }
  requestPermissions() {
    return this.permission();
  }

  start(opts: SttStartOptions): Promise<void> {
    if (this.starting) return this.starting;
    if (!this.committed) return Promise.reject(new Error('Dictation is already running'));
    const sessionId = ++this.sequence;
    this.opts = opts;
    this.committed = false;
    this.clearSubscriptions();
    this.starting = this.runStart(sessionId, opts).finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async runStart(sessionId: number, opts: SttStartOptions): Promise<void> {
    try {
      const native = await this.load();
      if (this.sequence !== sessionId) return;
      if (!native)
        throw new Error('This Android build does not include Parakeet. Install the updated app.');
      this.subscriptions = [
        native.addListener('onPartial', (event) => {
          if (event.sessionId === this.sequence && !this.committed) opts.onPartial?.(event.text);
        }),
        native.addListener('onFinal', (event) => this.commit(event.sessionId, event.text)),
        native.addListener('onError', (event) => {
          if (event.sessionId !== this.sequence || this.committed) return;
          this.committed = true;
          this.opts = null;
          this.clearSubscriptions();
          opts.onError?.(event.message);
        }),
      ];
      await native.prepare(); // Validates local files; never downloads.
      if (this.sequence !== sessionId) return;
      await native.start(sessionId, opts.endAfterPauseMs ?? 4000);
      if (this.sequence !== sessionId) await native.abort();
    } catch (error) {
      if (this.sequence === sessionId) {
        this.committed = true;
        this.clearSubscriptions();
        throw error;
      }
    }
  }

  private commit(sessionId: number, text: string) {
    if (sessionId !== this.sequence || this.committed) return;
    this.committed = true;
    const opts = this.opts;
    this.opts = null;
    this.clearSubscriptions();
    opts?.onFinal(text);
  }

  prewarm(): Promise<boolean> {
    if (!this.warming) {
      this.warming = (async () => {
        try {
          const native = await this.load();
          if (!native || !(await native.isInstalled())) return false;
          await native.prepare();
          return true;
        } catch {
          return false;
        }
      })().finally(() => {
        this.warming = null;
      });
    }
    return this.warming;
  }

  async stop(): Promise<void> {
    const sessionId = this.sequence;
    await this.starting;
    if (sessionId !== this.sequence) return;
    // Return value avoids depending on Expo event delivery order relative to the promise.
    const text = await this.native?.stop();
    this.commit(sessionId, text ?? '');
  }
  async abort(): Promise<void> {
    ++this.sequence;
    this.committed = true;
    this.opts = null;
    this.clearSubscriptions();
    await this.native?.abort();
  }
  async dispose(): Promise<void> {
    await this.abort();
    await this.warming;
    await this.starting?.catch(() => {});
    await this.native?.dispose();
  }
  private clearSubscriptions() {
    for (const subscription of this.subscriptions) subscription.remove();
    this.subscriptions = [];
  }
}
