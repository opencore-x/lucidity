/** Latency/accuracy tiers of the Parakeet Unified streaming encoder. Larger chunks buy accuracy
 *  and throughput at the cost of how soon words appear. */
export type ParakeetChunkTier = '320ms' | '640ms' | '1120ms' | '2080ms';

export interface ParakeetPrepareOptions {
  /** Defaults to `1120ms` — the tier with the best measured streaming WER (2.25%). */
  tier?: ParakeetChunkTier;
}

export interface ParakeetStartOptions {
  /** Auto-commit the turn after this much continuous silence. `0` disables endpointing, leaving
   *  the turn open until `stop()` — i.e. plain tap-to-stop. */
  silenceMs?: number;
}

export interface ParakeetPartialEvent {
  text: string;
}

export interface ParakeetFinalEvent {
  text: string;
  /** True when the utterance was committed by silence detection rather than an explicit
   *  `stop()` — i.e. the model ended the turn on its own. */
  endpointed: boolean;
}

export interface ParakeetErrorEvent {
  message: string;
}

export interface ParakeetProgressEvent {
  /** 0..1 while the model downloads. Not linear in bytes — it reads ~48% with 98% of the
   *  bytes already on disk, so don't drive a "time remaining" estimate off it. */
  progress: number;
}

export type ParakeetSttEvents = {
  onPartial: (event: ParakeetPartialEvent) => void;
  onFinal: (event: ParakeetFinalEvent) => void;
  onError: (event: ParakeetErrorEvent) => void;
  onDownloadProgress: (event: ParakeetProgressEvent) => void;
};
