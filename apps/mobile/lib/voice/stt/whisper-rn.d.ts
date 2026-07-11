/**
 * Ambient types for whisper.rn (#296).
 *
 * whisper.rn's `package.json` `exports` map defines only `"./*"` (no `"."` entry) and its
 * `react-native` condition target is malformed (`"src/*"`, missing the leading `./`). Under
 * our `moduleResolution: "bundler"` + `customConditions: ["react-native"]`, tsc can't resolve
 * the package's own `.d.ts` — so we declare the small surface the adapter uses here. Runtime
 * resolution is unaffected: Metro resolves the `whisper.rn/index.js` specifier fine (the same
 * one the reference example uses). Full types live in the package.
 */
declare module 'whisper.rn/index.js' {
  export interface TranscribeRealtimeEvent {
    isCapturing: boolean;
    data?: { result: string };
  }

  export interface TranscribeRealtimeOptions {
    language?: string;
    prompt?: string;
    realtimeAudioSec?: number;
    realtimeAudioSliceSec?: number;
    realtimeAudioMinSec?: number;
    audioSessionOnStartIos?: { category: string; options: string[]; mode: string };
    audioSessionOnStopIos?: string;
  }

  export interface WhisperContext {
    transcribeRealtime(options?: TranscribeRealtimeOptions): Promise<{
      stop: () => Promise<void>;
      subscribe: (cb: (event: TranscribeRealtimeEvent) => void) => void;
    }>;
    release(): Promise<void>;
  }

  export function initWhisper(opts: {
    filePath: string;
    useCoreMLIos?: boolean;
  }): Promise<WhisperContext>;

  export const AudioSessionIos: {
    Category: { PlayAndRecord: string; [k: string]: string };
    CategoryOption: { MixWithOthers: string; [k: string]: string };
    Mode: { Default: string; [k: string]: string };
  };
}
