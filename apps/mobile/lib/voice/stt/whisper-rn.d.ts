/**
 * Ambient types for whisper.rn 0.5.5 (#296).
 *
 * whisper.rn's `package.json` `exports` map defines only `"./*"` (no `"."` entry) and its
 * `react-native` condition target is malformed (`"src/*"`, missing the leading `./`). Under
 * our `moduleResolution: "bundler"` + `customConditions: ["react-native"]`, tsc can't resolve
 * the package's own `.d.ts` — so we declare the small surface we use here. Runtime resolution is
 * unaffected: the `./*` map means `whisper.rn/index.js` → `lib/module/index.js`, which Metro
 * resolves fine. Full types live in the package (`lib/typescript/index.d.ts`).
 */
declare module 'whisper.rn/index.js' {
  export interface TranscribeResult {
    result: string;
    segments?: unknown[];
  }

  /** iOS audio-session settings applied when realtime capture starts/stops. Loosely typed — we
   *  only pass a fixed PlayAndRecord+MixWithOthers config so an auto-spoken reply isn't cut off. */
  export interface AudioSessionSettingIos {
    category: string;
    options?: string[];
    mode?: string;
    active?: boolean;
  }

  export interface TranscribeRealtimeOptions {
    language?: string;
    prompt?: string;
    /** Realtime record max duration in seconds (default 30). */
    realtimeAudioSec?: number;
    /** Slice length (<30s) when `realtimeAudioSec` > 30, to stay within whisper's 30s window. */
    realtimeAudioSliceSec?: number;
    /** Min audio per slice before transcribe begins (default 1s). */
    realtimeAudioMinSec?: number;
    audioSessionOnStartIos?: AudioSessionSettingIos;
    audioSessionOnStopIos?: string | AudioSessionSettingIos;
    [k: string]: unknown;
  }

  /** One realtime event. `isCapturing: false` marks the final result. A multi-slice recording
   *  carries each slice's text in `slices`; a single slice puts the running result in `data`. */
  export interface TranscribeRealtimeEvent {
    isCapturing: boolean;
    isStoppedByAction?: boolean;
    code: number;
    data?: TranscribeResult;
    error?: string;
    slices?: Array<{ code: number; error?: string; data?: TranscribeResult }>;
  }

  export interface WhisperContext {
    /** Capture the mic and stream interim transcripts. Requires the mic permission. */
    transcribeRealtime(options?: TranscribeRealtimeOptions): Promise<{
      stop: () => Promise<void>;
      subscribe: (callback: (event: TranscribeRealtimeEvent) => void) => void;
    }>;
    release(): Promise<void>;
  }

  export function initWhisper(opts: {
    filePath: string | number;
    useCoreMLIos?: boolean;
    useGpu?: boolean;
    isBundleAsset?: boolean;
  }): Promise<WhisperContext>;
}
