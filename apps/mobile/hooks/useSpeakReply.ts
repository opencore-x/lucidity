import * as React from 'react';
import { resolveTtsEngine } from '@/lib/voice/tts';
import { SentenceStreamer } from '@/lib/voice/speakable';
import { useEnvStore } from '@/stores/envStore';
import type { AskMessage } from '@/hooks/useLucidAsk';

export interface SpeakReply {
  speaking: boolean;
  /** Stop immediately and drop the queue — barge-in, or voice mode turning off. */
  stop: () => void;
}

function lastLucid(messages: AskMessage[]): AskMessage | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.role === 'lucid') return messages[i];
  }
  return undefined;
}

/**
 * Speak Lucid's reply as it streams (#291): sentence-chunk the latest reply and feed the
 * chunks to the active TTS engine so speech starts on the first sentence instead of waiting
 * for the whole turn. Only replies that BEGIN after voice mode is on are spoken — toggling
 * voice on doesn't narrate the back-scroll.
 *
 * The queue is engine-agnostic (one utterance at a time, next on `onDone`) so it works the
 * same for the free device voice and a future streaming ElevenLabs engine.
 */
export function useSpeakReply(opts: { enabled: boolean; messages: AskMessage[] }): SpeakReply {
  const { enabled, messages } = opts;
  const provider = useEnvStore((s) => s.ttsProvider);
  const rate = useEnvStore((s) => s.speechRate);
  const engine = React.useMemo(() => resolveTtsEngine(provider), [provider]);

  const [speaking, setSpeaking] = React.useState(false);
  const queueRef = React.useRef<string[]>([]);
  const speakingRef = React.useRef(false);
  const activeIdRef = React.useRef<string | null>(null);
  const streamerRef = React.useRef<SentenceStreamer | null>(null);
  // Replies with an id timestamp before this are history — never narrated.
  const enabledSinceRef = React.useRef<number>(0);
  const rateRef = React.useRef(rate);
  rateRef.current = rate;

  const stop = React.useCallback(() => {
    queueRef.current = [];
    speakingRef.current = false;
    setSpeaking(false);
    void engine.stop();
  }, [engine]);

  const pump = React.useCallback(() => {
    if (speakingRef.current) return;
    const next = queueRef.current.shift();
    if (next == null) {
      setSpeaking(false);
      return;
    }
    speakingRef.current = true;
    setSpeaking(true);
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
    [pump],
  );

  // Mark when voice mode switched on, and stop speaking the moment it switches off.
  React.useEffect(() => {
    if (enabled) enabledSinceRef.current = Date.now();
    else stop();
  }, [enabled, stop]);

  React.useEffect(() => {
    if (!enabled) return;
    const last = lastLucid(messages);
    if (!last) return;
    const ts = Number(last.id.slice(2));
    if (Number.isFinite(ts) && ts < enabledSinceRef.current) return; // pre-voice reply

    if (activeIdRef.current !== last.id) {
      activeIdRef.current = last.id;
      streamerRef.current = new SentenceStreamer();
    }
    const streamer = streamerRef.current!;
    enqueue(streamer.push(last.text));

    // Turn settled — speak the trailing partial sentence the boundary splitter never emitted.
    if (last.state && last.state !== 'streaming') {
      const rest = streamer.flush(last.text);
      if (rest) enqueue([rest]);
    }
  }, [enabled, messages, enqueue]);

  return { speaking, stop };
}
