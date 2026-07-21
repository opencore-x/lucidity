import * as React from 'react';
import { resolveTtsEngine } from '@/lib/voice/tts';
import { setReplySpeaking } from '@/lib/voice/tts/speaker';
import { SentenceStreamer } from '@/lib/voice/speakable';
import { useEnvStore } from '@/stores/envStore';
import type { AskMessage } from '@/hooks/useLucidAsk';
import type { TtsClip } from '@/lib/voice/types';

export interface SpeakReply {
  speaking: boolean;
  /**
   * The sentence being spoken right now, or null between utterances (#326).
   *
   * Exposed so a caption can be paced by the voice rather than by a timer — the voice overlay
   * shows this one line and lets it change as the speech moves through the reply. It's the
   * queue's current head, which this hook already tracked; it just wasn't visible.
   */
  utterance: string | null;
  /**
   * Audio is on its way but hasn't started — Kokoro is synthesising (#326).
   *
   * Its own flag because `speaking` is false here and `utterance` is still null, so from the
   * outside this window is indistinguishable from idle. It isn't: it's several seconds of the
   * user waiting, and anything showing progress needs to keep showing it.
   */
  preparing: boolean;
  /** Stop immediately and drop the queue — barge-in (the user starts talking again). */
  stop: () => void;
}

function lastLucid(messages: AskMessage[]): AskMessage | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.role === 'lucid') return messages[i];
  }
  return undefined;
}

/**
 * Speak Lucid's reply as it streams (#291) — but only for VOICE-initiated turns. There's no
 * persistent "voice mode": you talk, Lucid talks back; you type, it stays silent. The screen
 * flips `shouldSpeakRef` to true right before sending a spoken turn; this hook consumes that
 * flag when the matching reply first appears and speaks that reply (and only that one).
 *
 * Sentences are chunked so speech starts on the first sentence, and the queue is engine-agnostic
 * (next utterance on `onDone`) so a streaming ElevenLabs engine drops in unchanged.
 */
export function useSpeakReply(opts: {
  messages: AskMessage[];
  /** Set true by the caller immediately before a spoken send; consumed here. */
  shouldSpeakRef: React.MutableRefObject<boolean>;
}): SpeakReply {
  const { messages, shouldSpeakRef } = opts;
  const rate = useEnvStore((s) => s.speechRate);
  const engine = React.useMemo(() => resolveTtsEngine(), []);

  const [speaking, setSpeaking] = React.useState(false);
  const [utterance, setUtterance] = React.useState<string | null>(null);
  const [preparing, setPreparing] = React.useState(false);
  const queueRef = React.useRef<string[]>([]);
  const speakingRef = React.useRef(false);
  /** The pump loop is running. Cleared by `stop` to break it mid-flight. */
  const runningRef = React.useRef(false);
  const activeIdRef = React.useRef<string | null>(null);
  const streamerRef = React.useRef<SentenceStreamer | null>(null);
  // Whether the reply we're currently tracking should be spoken (decided once, when it appears).
  const speakThisReplyRef = React.useRef(false);
  const rateRef = React.useRef(rate);
  rateRef.current = rate;

  const stop = React.useCallback(() => {
    queueRef.current = [];
    // Clearing this is what breaks the pump loop — it re-checks after every await, so a stop
    // during synthesis or playback drops out instead of speaking one more sentence.
    runningRef.current = false;
    speakingRef.current = false;
    setSpeaking(false);
    setPreparing(false);
    setUtterance(null);
    setReplySpeaking(false);
    void engine.stop();
  }, [engine]);
  // `stop` is handed to the shared speaker so the Stop fab can reach in here; a ref keeps that
  // registration pointing at the latest closure.
  const stopRef = React.useRef(stop);
  stopRef.current = stop;

  /**
   * Drain the sentence queue, speaking each in turn.
   *
   * Uses the engine's `synthesize()` → `play()` split when it has one, which matters for two
   * reasons. Kokoro runs model inference per sentence, so plain `speak()` meant the caption fired
   * seconds before any audio existed — the text ran ahead of the voice. Awaiting the clip and
   * setting `utterance` immediately before `play()` puts them together. And synthesising the NEXT
   * sentence while the current one plays removes the multi-second gap that otherwise falls between
   * every sentence, which is exactly what `TtsEngine.synthesize` was added for — `speaker.ts` has
   * always used it; this path never did.
   */
  const pump = React.useCallback(() => {
    if (runningRef.current) return;
    runningRef.current = true;

    setPreparing(true); // synthesis starts now; nothing is audible yet
    void (async () => {
      const opts = { rate: rateRef.current };
      const synth = (text: string): Promise<TtsClip> =>
        engine.synthesize
          ? engine.synthesize(text, opts)
          : // No split available (the device recogniser synthesises instantly), so wrap `speak`
            // to look like a clip and keep one code path below.
            Promise.resolve({
              play: () =>
                new Promise<void>((resolve) => {
                  void engine.speak(text, {
                    ...opts,
                    onDone: () => resolve(),
                    onError: () => resolve(), // a failed sentence must not stall the queue
                  });
                }),
            });

      try {
        for (;;) {
          const text = queueRef.current.shift();
          if (text == null) break;
          if (!runningRef.current) break;

          // Serial, NOT prefetched: on this executorch + audio-api stack, synthesizing the next
          // sentence while the current one plays makes Kokoro's forward() fail instantly and drop
          // that sentence (proven via the voice diagnostics — see speaker.ts speakChunks). So synth
          // and playback must not overlap: synthesize this sentence, then play it. The cost is a
          // synth-length gap between sentences; the `preparing` flag covers it in the overlay.
          setPreparing(true);
          const clip = await synth(text);
          if (!runningRef.current) break; // stopped while we were synthesising

          setSpeaking(true);
          setPreparing(false);
          setUtterance(text);
          setReplySpeaking(true, () => stopRef.current());
          await clip.play();
          if (!runningRef.current) break;
        }
      } finally {
        runningRef.current = false;
        speakingRef.current = false;
        setSpeaking(false);
        setPreparing(false);
        setUtterance(null);
        setReplySpeaking(false); // queue drained → the Stop fab goes away with the audio
      }
    })();
  }, [engine]);

  const enqueue = React.useCallback(
    (sentences: string[]) => {
      if (!sentences.length) return;
      queueRef.current.push(...sentences);
      pump();
    },
    [pump]
  );

  React.useEffect(() => {
    const last = lastLucid(messages);
    if (!last) return;

    if (activeIdRef.current !== last.id) {
      // A new reply just appeared — decide once whether to speak it, and consume the flag.
      activeIdRef.current = last.id;
      streamerRef.current = new SentenceStreamer();
      speakThisReplyRef.current = shouldSpeakRef.current;
      shouldSpeakRef.current = false;
    }
    if (!speakThisReplyRef.current) return;

    const streamer = streamerRef.current!;
    enqueue(streamer.push(last.text));
    if (last.state && last.state !== 'streaming') {
      const rest = streamer.flush(last.text);
      if (rest) enqueue([rest]);
    }
  }, [messages, enqueue, shouldSpeakRef]);

  // Stop speaking if the screen unmounts.
  React.useEffect(() => stop, [stop]);

  return { speaking, utterance, preparing, stop };
}
