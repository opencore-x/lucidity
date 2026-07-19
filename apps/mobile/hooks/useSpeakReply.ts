import * as React from 'react';
import { resolveTtsEngine } from '@/lib/voice/tts';
import { setReplySpeaking } from '@/lib/voice/tts/speaker';
import { SentenceStreamer } from '@/lib/voice/speakable';
import { useEnvStore } from '@/stores/envStore';
import type { AskMessage } from '@/hooks/useLucidAsk';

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
  const queueRef = React.useRef<string[]>([]);
  const speakingRef = React.useRef(false);
  const activeIdRef = React.useRef<string | null>(null);
  const streamerRef = React.useRef<SentenceStreamer | null>(null);
  // Whether the reply we're currently tracking should be spoken (decided once, when it appears).
  const speakThisReplyRef = React.useRef(false);
  const rateRef = React.useRef(rate);
  rateRef.current = rate;

  const stop = React.useCallback(() => {
    queueRef.current = [];
    speakingRef.current = false;
    setSpeaking(false);
    setUtterance(null);
    setReplySpeaking(false);
    void engine.stop();
  }, [engine]);
  // `stop` is handed to the shared speaker so the Stop fab can reach in here; a ref keeps that
  // registration pointing at the latest closure.
  const stopRef = React.useRef(stop);
  stopRef.current = stop;

  const pump = React.useCallback(() => {
    if (speakingRef.current) return;
    const next = queueRef.current.shift();
    if (next == null) {
      setSpeaking(false);
      setUtterance(null);
      setReplySpeaking(false); // queue drained → the Stop fab goes away with the audio
      return;
    }
    speakingRef.current = true;
    setSpeaking(true);
    setUtterance(next);
    // Mirror into the shared flag so the speaker fab lights up for auto-spoken replies too.
    setReplySpeaking(true, () => stopRef.current());
    void engine.speak(next, {
      rate: rateRef.current,
      onDone: () => {
        speakingRef.current = false;
        pump();
      },
      onError: () => {
        speakingRef.current = false;
        pump();
      },
    });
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

  return { speaking, utterance, stop };
}
