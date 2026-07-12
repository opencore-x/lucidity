// Types come from the local ambient shim (whisper-rn.d.ts) — whisper.rn's `exports` map has no
// "." entry and a malformed `react-native` target, so bare `from 'whisper.rn'` doesn't resolve.
// The `whisper.rn/...index.js` specifiers are what Metro resolves at runtime (the `./*` map sends
// them at the compiled `lib/module/*`). Native modules are imported LAZILY so importing this file
// at app start never touches native code — an unlinked module would otherwise crash with
// `new NativeEventEmitter(null)`.
import type { WhisperContext, WhisperVadContext } from 'whisper.rn/index.js';
import type { RingBufferVad as RingBufferVadType } from 'whisper.rn/realtime-transcription/index.js';
import type { AudioPcmStreamAdapter as AudioPcmStreamAdapterType } from 'whisper.rn/realtime-transcription/adapters/AudioPcmStreamAdapter.js';
import type { SttEngine, SttStartOptions } from '../types';
import { modelPath, isInstalled } from '../modelStore';
// Silero VAD weights (~880 KB), bundled so speech detection is always available offline. Metro
// treats `.bin` as an asset (metro.config.js), so this import is just an asset id at bundle time.
import VAD_MODEL from '../../../assets/ggml-silero-v6.2.0.bin';

// Below this a "speech" segment is almost certainly a VAD twitch, not a word — skip it so Whisper
// isn't handed a scrap of noise to hallucinate over. ~0.25s of 16 kHz 16-bit mono PCM.
const MIN_UTTERANCE_BYTES = 8000;

/**
 * On-device Whisper STT (#296), consuming a model downloaded via the #295 catalog.
 *
 * whisper.rn 0.6.0 dropped the old `transcribeRealtime` (which transcribed fine but never
 * auto-stopped) in favour of a `RealtimeTranscriber` gated by a Silero VAD. The VAD half works, but
 * the transcriber's `SliceManager.addAudioData` recurses forever — leaking a ~1 MB slice per
 * iteration until `RangeError: Cannot allocate … ArrayBuffer` — the moment one accumulated speech
 * chunk exceeds a slice's byte budget, so it crashed before ever transcribing a slice.
 *
 * So we drive the two WORKING primitives directly and do the slicing ourselves:
 *   AudioPcmStreamAdapter (mic → 16 kHz mono int16 PCM)
 *     → RingBufferVad (speech-start / continue / end detection — this part is solid)
 *       → on speech-end, `WhisperContext.transcribeData()` on the accumulated utterance.
 * We own the accumulation, so the SliceManager recursion never runs. Each utterance's text is
 * folded into a running transcript emitted via `onPartial`; the caller (`useVoiceInput`) owns
 * end-of-turn via its trailing-silence timer, which our partials keep armed.
 */
export class WhisperStt implements SttEngine {
  readonly id: string;
  readonly label = 'Whisper (on-device)';
  readonly supportsPartials = true;

  private ctx: WhisperContext | null = null;
  private vad: WhisperVadContext | null = null;
  private audioStream: AudioPcmStreamAdapterType | null = null;
  private ringVad: RingBufferVadType | null = null;
  private opts: SttStartOptions | null = null;
  // utteranceIndex → latest text for that utterance. Concatenated (index order) into the transcript.
  private slices = new Map<number, string>();
  private utteranceIndex = 0;
  // PCM chunks for the utterance currently being spoken (VAD speech-start → speech-end).
  private pending: Uint8Array[] = [];
  private pendingBytes = 0;
  // Whisper transcribes one buffer at a time; chain utterance transcriptions so they never overlap.
  private transcribeChain: Promise<void> = Promise.resolve();
  // Bumped every start()/abort() so a transcription that finishes after the session ends is dropped.
  private session = 0;

  constructor(private readonly modelId: string) {
    this.id = `whisper-${modelId}`;
  }

  async isAvailable(): Promise<boolean> {
    return isInstalled(this.modelId); // the model file must be downloaded
  }

  // Reuse the mic permission expo-speech-recognition already requests (its plugin sets
  // NSMicrophoneUsageDescription) — whisper's PCM capture uses the same OS grant.
  async requestPermissions(): Promise<boolean> {
    try {
      const { ExpoSpeechRecognitionModule } = await import('expo-speech-recognition');
      const res = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      return !!res.granted;
    } catch {
      return false;
    }
  }

  /** Best transcript so far: every utterance's latest text, joined in order. */
  private joined(): string {
    return [...this.slices.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, t]) => t)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private async ensureCtx(): Promise<WhisperContext> {
    // Metal-first: skip the Core ML encoder (an extra per-device compiled artifact) until latency
    // demands it. Loaded on first capture, released on dispose().
    if (!this.ctx) {
      const { initWhisper } = await import('whisper.rn/index.js');
      this.ctx = await initWhisper({ filePath: modelPath(this.modelId), useCoreMLIos: false });
    }
    return this.ctx;
  }

  private async ensureVad(): Promise<WhisperVadContext> {
    if (!this.vad) {
      const { initWhisperVad } = await import('whisper.rn/index.js');
      // CPU, not GPU. On GPU the tiny (~880 KB) Silero VAD shares Metal with the Whisper context
      // (and Kokoro TTS), and concurrent Metal allocations under memory pressure threw
      // `std::bad_alloc` from `detectSpeechData` mid-capture. CPU inference is trivially fast here
      // and sidesteps that contention.
      this.vad = await initWhisperVad({ filePath: VAD_MODEL, useGpu: false });
    }
    return this.vad;
  }

  async start(opts: SttStartOptions): Promise<void> {
    await this.teardownCapture(); // clean up any prior session

    const session = ++this.session;
    console.log('[whisperStt] start(): model', this.modelId);
    const ctx = await this.ensureCtx();
    console.log('[whisperStt] whisper ctx ready');
    const vadCtx = await this.ensureVad();
    console.log('[whisperStt] vad ctx ready');

    const { RingBufferVad } = await import('whisper.rn/realtime-transcription/index.js');
    const { AudioPcmStreamAdapter } = await import(
      'whisper.rn/realtime-transcription/adapters/AudioPcmStreamAdapter.js'
    );

    this.opts = opts;
    this.slices.clear();
    this.utteranceIndex = 0;
    this.pending = [];
    this.pendingBytes = 0;

    // maxSpeechDurationS force-ends (and so transcribes) an unbroken utterance every 6s. That both
    // bounds our own PCM accumulation and guarantees a first `onPartial` before useVoiceInput's 9s
    // "no speech at all" backstop fires — otherwise a >9s monologue would be committed as empty.
    const ringVad = new RingBufferVad(vadCtx, {
      vadPreset: 'default',
      vadOptions: { maxSpeechDurationS: 6 },
    });
    const audioStream = new AudioPcmStreamAdapter();
    this.ringVad = ringVad;
    this.audioStream = audioStream;

    ringVad.onSpeechStart((_confidence, preRoll) => {
      // New utterance. Seed it with the VAD's ~1s pre-roll so the first word isn't clipped.
      this.pending = preRoll?.byteLength ? [preRoll] : [];
      this.pendingBytes = preRoll?.byteLength ?? 0;
      console.log('[whisperStt] speech start');
    });
    ringVad.onSpeechContinue((_confidence, chunk) => {
      if (chunk?.byteLength) {
        this.pending.push(chunk);
        this.pendingBytes += chunk.byteLength;
      }
    });
    ringVad.onSpeechEnd(() => {
      const buf = this.drainPending();
      console.log('[whisperStt] speech end →', buf ? `${buf.byteLength} bytes` : 'too short, skipped');
      if (buf) this.enqueueTranscribe(buf, session);
    });
    ringVad.onError((m) => console.warn('[whisperStt] vad error (non-fatal):', m));

    audioStream.onData((d) => {
      if (d?.data?.byteLength) ringVad.processAudio(d.data);
    });
    audioStream.onError((m) => {
      // A capture failure means no audio → no transcript, so surface it (unlike transient VAD hiccups).
      console.warn('[whisperStt] audio capture error:', m);
      this.opts?.onError?.(typeof m === 'string' ? m : 'Audio capture error');
    });

    await audioStream.initialize({
      sampleRate: 16000,
      channels: 1,
      bitsPerSample: 16,
      bufferSize: 16 * 1024,
    });
    await audioStream.start();
    console.log('[whisperStt] capturing');
  }

  /** Concatenate the pending utterance's PCM chunks into one buffer, or null if it's too short to be
   *  real speech. Always resets the accumulator. */
  private drainPending(): Uint8Array | null {
    const chunks = this.pending;
    const bytes = this.pendingBytes;
    this.pending = [];
    this.pendingBytes = 0;
    if (bytes < MIN_UTTERANCE_BYTES) return null;
    const out = new Uint8Array(bytes);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  /** Transcribe one utterance and fold its text into the running transcript. Chained so whisper only
   *  runs one transcription at a time; guarded by `session` so a late result from an ended capture
   *  is discarded. */
  private enqueueTranscribe(buf: Uint8Array, session: number): void {
    const index = this.utteranceIndex++;
    this.transcribeChain = this.transcribeChain.then(async () => {
      const ctx = this.ctx;
      const opts = this.opts;
      if (!ctx || !opts || session !== this.session) return;
      try {
        const { promise } = ctx.transcribeData(buf.buffer as ArrayBuffer, {
          language: opts.lang ?? 'en',
          // initial_prompt biasing — stronger than Apple's contextualStrings for our jargon.
          prompt: opts.contextualStrings?.length ? opts.contextualStrings.join(', ') : undefined,
        });
        const result = await promise;
        if (session !== this.session) return; // capture ended (or a new one started) while transcribing
        const text = (result?.result ?? '').trim();
        console.log('[whisperStt] transcribed utterance', index, '→', JSON.stringify(text));
        if (text) {
          this.slices.set(index, text);
          opts.onPartial?.(this.joined());
        }
      } catch (e) {
        console.warn('[whisperStt] transcribe error (non-fatal):', e);
      }
    });
  }

  /** Stop + release the mic and reset the VAD, keeping the model/VAD contexts loaded for reuse. */
  private async teardownCapture(): Promise<void> {
    const stream = this.audioStream;
    const vad = this.ringVad;
    this.audioStream = null;
    this.ringVad = null;
    this.pending = [];
    this.pendingBytes = 0;
    if (stream) {
      try {
        await stream.stop();
      } catch {
        // already stopped
      }
      try {
        await stream.release();
      } catch {
        // already released
      }
    }
    if (vad) {
      try {
        await vad.reset();
      } catch {
        // nothing to flush
      }
    }
  }

  /** Flush the in-progress utterance, wait for queued transcriptions, then emit the final transcript.
   *  (useVoiceInput drives end-of-turn via `abort()`; this exists for the SttEngine contract.) */
  async stop(): Promise<void> {
    const tail = this.drainPending();
    const session = this.session;
    await this.teardownCapture();
    if (tail) this.enqueueTranscribe(tail, session);
    await this.transcribeChain; // let every queued transcription finish
    const final = this.joined();
    if (final) this.opts?.onFinal(final);
  }

  /** Discard the in-flight capture without transcribing the tail (voice mode off, or one-shot commit).
   *  Bumping `session` drops any transcription still in flight. */
  async abort(): Promise<void> {
    this.session += 1;
    await this.teardownCapture();
    this.slices.clear();
    this.utteranceIndex = 0;
  }

  // Release the heavy contexts when voice mode closes — a loaded model holds hundreds of MB.
  async dispose(): Promise<void> {
    await this.abort();
    try {
      await this.vad?.release();
    } catch {
      // already released
    }
    try {
      await this.ctx?.release();
    } catch {
      // already released
    }
    this.vad = null;
    this.ctx = null;
  }
}
