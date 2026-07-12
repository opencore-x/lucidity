/**
 * Ambient types for whisper.rn (#296).
 *
 * whisper.rn's `package.json` `exports` map defines only `"./*"` (no `"."` entry) and its
 * `react-native` condition target is malformed (`"src/*"`, missing the leading `./`). Under
 * our `moduleResolution: "bundler"` + `customConditions: ["react-native"]`, tsc can't resolve
 * the package's own `.d.ts` — so we declare the small surface we use here. Runtime resolution is
 * unaffected: the `./*` map means `whisper.rn/index.js` → `lib/module/index.js`,
 * `whisper.rn/realtime-transcription/index.js` → `lib/module/realtime-transcription/index.js`,
 * etc., which Metro resolves fine. Full types live in the package.
 */
declare module 'whisper.rn/index.js' {
  export interface TranscribeResult {
    result: string;
    segments?: unknown[];
  }
  export interface TranscribeOptions {
    language?: string;
    prompt?: string;
    [k: string]: unknown;
  }

  /** The subset the RealtimeTranscriber calls plus what we init/release. */
  export interface WhisperContext {
    transcribeData(
      data: ArrayBuffer,
      options: TranscribeOptions
    ): { stop: () => Promise<void>; promise: Promise<TranscribeResult> };
    release(): Promise<void>;
  }
  export function initWhisper(opts: {
    filePath: string;
    useCoreMLIos?: boolean;
  }): Promise<WhisperContext>;

  export interface VadOptions {
    threshold?: number;
    minSpeechDurationMs?: number;
    minSilenceDurationMs?: number;
    maxSpeechDurationS?: number;
    speechPadMs?: number;
    samplesOverlap?: number;
  }
  /** Silero VAD context. `detectSpeechData` is what RingBufferVad drives internally. */
  export interface WhisperVadContext {
    id: number;
    detectSpeechData(
      data: ArrayBuffer | string,
      options?: VadOptions
    ): Promise<Array<{ t0: number; t1: number }>>;
    release(): Promise<void>;
  }
  export function initWhisperVad(opts: {
    /** A `require()`'d bundled asset (number) or a local file path. */
    filePath: string | number;
    isBundleAsset?: boolean;
    useGpu?: boolean;
    nThreads?: number;
  }): Promise<WhisperVadContext>;
}

declare module 'whisper.rn/realtime-transcription/index.js' {
  import type { WhisperVadContext, VadOptions } from 'whisper.rn/index.js';

  /** A transcribe result for one slice (fires repeatedly per slice as realtime refines it). */
  export interface RealtimeTranscribeEvent {
    type: 'start' | 'transcribe' | 'end' | 'error';
    sliceIndex: number;
    data?: { result: string };
    isCapturing: boolean;
  }
  export interface RealtimeVadEvent {
    type: 'speech_start' | 'speech_end' | 'speech_continue' | 'silence';
    confidence: number;
    sliceIndex: number;
  }
  export interface RealtimeTranscriberCallbacks {
    onTranscribe?: (event: RealtimeTranscribeEvent) => void;
    onVad?: (event: RealtimeVadEvent) => void;
    onStatusChange?: (isActive: boolean) => void;
    onError?: (error: string) => void;
  }
  interface RealtimeTranscribeOptionsLike {
    language?: string;
    prompt?: string;
  }
  export interface RealtimeOptions {
    audioSliceSec?: number;
    audioMinSec?: number;
    transcribeOptions?: RealtimeTranscribeOptionsLike;
    initialPrompt?: string;
    audioStreamConfig?: { sampleRate?: number; channels?: number; bitsPerSample?: number };
    /** Receives the transcriber's internal state-machine log lines (audio start/stop, VAD
     *  speech-start/end, per-slice transcribe results). Invaluable for diagnosing a silent stall. */
    logger?: (message: string) => void;
  }
  export interface AudioStreamInterface {
    initialize(config: unknown): Promise<void>;
    start(): Promise<void>;
    stop(): Promise<void>;
    isRecording(): boolean;
    onData(cb: (data: unknown) => void): void;
    onError(cb: (e: string) => void): void;
    onStatusChange(cb: (r: boolean) => void): void;
    release(): Promise<void>;
  }
  export interface RealtimeTranscriberDependencies {
    whisperContext: unknown;
    vadContext?: unknown;
    audioStream: AudioStreamInterface;
    fs?: unknown;
  }
  export class RealtimeTranscriber {
    constructor(
      deps: RealtimeTranscriberDependencies,
      options?: RealtimeOptions,
      callbacks?: RealtimeTranscriberCallbacks
    );
    start(): Promise<void>;
    stop(): Promise<void>;
    release(): Promise<void>;
    reset(): void;
    nextSlice(): Promise<void>;
    updateVadOptions(options: Partial<VadOptions>): void;
  }

  export type VadPreset =
    | 'default'
    | 'sensitive'
    | 'very-sensitive'
    | 'conservative'
    | 'very-conservative'
    | 'continuous'
    | 'meeting'
    | 'noisy';
  export const VAD_PRESETS: Record<VadPreset, Record<string, number>>;

  /** Streaming wrapper around a WhisperVadContext — the shape RealtimeTranscriber expects. */
  export class RingBufferVad {
    constructor(
      vadContext: WhisperVadContext,
      options?: {
        vadPreset?: VadPreset;
        vadOptions?: Partial<VadOptions>;
        sampleRate?: number;
        preRecordingBufferMs?: number;
        inferenceIntervalMs?: number;
      }
    );
    processAudio(data: Uint8Array): void;
    /** `data` is the ~1s pre-roll ring buffer captured just before speech began. */
    onSpeechStart(cb: (confidence: number, data: Uint8Array) => void): void;
    /** `data` is the audio chunk for this VAD interval while speech continues. */
    onSpeechContinue(cb: (confidence: number, data: Uint8Array) => void): void;
    onSpeechEnd(cb: (confidence: number) => void): void;
    onError(cb: (message: string) => void): void;
    reset(): Promise<void>;
    flush(): Promise<void>;
  }
}

declare module 'whisper.rn/realtime-transcription/adapters/AudioPcmStreamAdapter.js' {
  import type { AudioStreamInterface } from 'whisper.rn/realtime-transcription/index.js';
  /** One mic buffer delivered by `onData`: `data` is 16-bit little-endian PCM. */
  export interface PcmStreamData {
    data: Uint8Array;
    sampleRate: number;
    channels: number;
    timestamp: number;
  }
  export interface PcmStreamConfig {
    sampleRate?: number;
    channels?: number;
    bitsPerSample?: number;
    bufferSize?: number;
  }
  /** Mic → 16 kHz mono PCM, backed by @fugood/react-native-audio-pcm-stream. */
  export class AudioPcmStreamAdapter implements AudioStreamInterface {
    constructor();
    initialize(config?: PcmStreamConfig): Promise<void>;
    start(): Promise<void>;
    stop(): Promise<void>;
    isRecording(): boolean;
    onData(cb: (data: PcmStreamData) => void): void;
    onError(cb: (e: string) => void): void;
    onStatusChange(cb: (r: boolean) => void): void;
    release(): Promise<void>;
  }
}

/** Bundled ggml/Silero binary weights imported via Metro's asset pipeline → an asset id. */
declare module '*.bin' {
  const asset: number;
  export default asset;
}
