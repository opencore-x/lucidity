/**
 * The pluggable voice seam (M8). Everything that speaks or listens goes through one of
 * these two interfaces, so the concrete engine (Apple on-device today, a downloaded
 * Whisper model or ElevenLabs tomorrow) can be swapped at runtime from Settings without
 * the chat UI knowing which one is live. See .claude/voice-chat-notes.md for the why.
 */

/** Speech-to-text engine. `id` is stable ('apple', 'parakeet-unified', …) and used as the
 *  persisted selection key. An engine that isn't installed/available reports
 *  `isAvailable() → false` rather than throwing on import, so a missing native module
 *  degrades to "voice unavailable" instead of a crash. */
export interface SttEngine {
  readonly id: string;
  readonly label: string;
  /** True only when live partial (interim) transcripts stream while the user speaks.
   *  Apple: true. Whisper: false (chunk-based, transcribes on stop). The mic UI reads
   *  this to decide whether to show a live transcript or a "release → transcribe" spinner. */
  readonly supportsPartials: boolean;
  isAvailable(): Promise<boolean>;
  /** Ask for mic + speech-recognition permission. Returns whether it was granted. */
  requestPermissions(): Promise<boolean>;
  /** Begin capturing. Results arrive via the callbacks; a final transcript is guaranteed
   *  on a clean `stop()` (or an error via `onError`). */
  start(opts: SttStartOptions): Promise<void>;
  /** Stop capturing and commit — a final `onFinal` should still fire with the result. */
  stop(): Promise<void>;
  /** Cancel without committing anything (barge-in / discard). */
  abort(): Promise<void>;
  /** Load whatever `start()` would otherwise load on the critical path, ahead of the first tap.
   *  Optional — Apple's recognizer holds nothing, so it doesn't implement this.
   *
   *  Worth being precise about what this buys: the mic tap is only installed once `start()` has
   *  finished loading the model, and audio spoken before that isn't buffered — it is never
   *  captured at all. On a cold process that silently swallowed the front of the first utterance.
   *  Must be idempotent and must never throw: a failed prewarm isn't worth surfacing, because
   *  `start()` will hit the same failure and report it with the UI that exists for it.
   *  Resolves true when the engine is loaded and a `start()` will not have to load anything. */
  prewarm?(): Promise<boolean>;
  /** Release any heavy resources (e.g. a loaded Whisper model context, hundreds of MB) when
   *  the engine is no longer needed. Optional — the Apple engine holds nothing to free. */
  dispose?(): Promise<void>;
}

export interface SttStartOptions {
  onPartial?: (text: string) => void;
  onFinal: (text: string) => void;
  onError?: (message: string) => void;
  /** Domain vocabulary to bias recognition toward — Apple's `contextualStrings`,
   *  Whisper's `initial_prompt`. Seeded with our jargon so "Turborepo"/"Drizzle" land. */
  contextualStrings?: string[];
  /** BCP-47 tag; defaults to the device locale. */
  lang?: string;
  /** End the turn after this long with no new words, once something has been said. For hands-free
   *  capture of short instructions (the Act pill). Apple's recognizer otherwise keeps listening until
   *  a tap; Parakeet otherwise waits four seconds, which suits dictation and not a command. */
  endAfterPauseMs?: number;
}

/** A pre-synthesized utterance, ready to play. `play()` resolves when playback finishes (or is
 *  stopped). Produced by {@link TtsEngine.synthesize} so a caller can synthesize the next sentence
 *  while the current one is still playing. */
export interface TtsClip {
  play(): Promise<void>;
}

/** Text-to-speech engine. */
export interface TtsEngine {
  readonly id: string;
  readonly label: string;
  isAvailable(): Promise<boolean>;
  /** Speak `text`. Resolves when the utterance has been *queued* (not when it finishes —
   *  use `opts.onDone` for that), so callers can pipeline sentences without gaps. */
  speak(text: string, opts?: TtsSpeakOptions): Promise<void>;
  /** Optional split of `speak()` into synthesize-now / play-later. A synthesis-heavy on-device
   *  voice (Kokoro runs model inference per sentence) otherwise leaves a multi-second gap between
   *  sentences, because the next sentence is only synthesized once the current finishes playing.
   *  Returning a {@link TtsClip} lets the caller kick off the next synthesis DURING playback, so
   *  the gap disappears. Engines that don't implement it are driven sequentially via `speak()`. */
  synthesize?(text: string, opts?: TtsSpeakOptions): Promise<TtsClip>;
  /** Stop immediately and drop anything queued (barge-in). */
  stop(): Promise<void>;
  isSpeaking(): Promise<boolean>;
}

export interface TtsSpeakOptions {
  /** 0..1 on the device engine (0.5 ≈ natural). Providers map onto their own scale. */
  rate?: number;
  /** Engine-specific voice id. */
  voice?: string;
  onDone?: () => void;
  onError?: (message: string) => void;
  /** The raw synthesized audio for this utterance, handed over the moment it's produced (before
   *  playback). Only the voice-diagnostics capture uses it — normal playback ignores it. Engines
   *  that synthesize a waveform (Kokoro) call it; others don't. */
  onWave?: (wave: Float32Array) => void;
}

/**
 * A downloadable on-device STT model (v2, #295). The catalog is a manifest fetched at
 * runtime, so new/better models appear without an app release. `label` is outcome-based
 * ("Balanced — 466 MB"), never a raw SKU.
 */
export interface VoiceModel {
  id: string;
  label: string;
  sizeBytes: number;
  url: string;
  /** Lowercase hex sha256 of the file — verified after download; a mismatch discards it. */
  sha256: string;
  qualityTier: 'balanced' | 'high' | (string & {});
  /** Coarse floor ("A15", "A17") — heavier models are gated off older chips. Advisory. */
  minDeviceClass?: string;
}
