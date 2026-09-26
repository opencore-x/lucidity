import * as React from 'react';
import { initExecutorch, models, useTextToSpeech } from 'react-native-executorch';
import { ExpoResourceFetcher } from 'react-native-executorch-expo-resource-fetcher';
import { AudioContext, type AudioBufferSourceNode } from 'react-native-audio-api';
import { useEnvStore } from '@/stores/envStore';
import { kokoroBridge } from './kokoroBridge';
import { oneAtATime } from './oneAtATime';

// executorch 0.9+ requires a ResourceFetcher adapter to be registered before any model can
// download/load. Register the Expo adapter (wraps expo-file-system) once, at module load — this
// module is lazy-loaded only when Kokoro is selected, so it runs before `useTextToSpeech` fetches.
initExecutorch({ resourceFetcher: ExpoResourceFetcher });

/**
 * The live Kokoro engine (#293). Mounted by `<KokoroProvider>` ONLY when the user has selected
 * the Kokoro reply voice — so `react-native-executorch` (and its ~300 MB model download) is
 * never loaded otherwise. Runs executorch's `useTextToSpeech` hook, plays the returned 24 kHz
 * waveform via `react-native-audio-api`, and publishes an imperative handle to `kokoroBridge`
 * for `KokoroTts` to drive. Renders nothing.
 *
 * Default export so `KokoroProvider` can `React.lazy(() => import('./KokoroInner'))` it — that
 * defers the native import to render time, where the provider's ErrorBoundary can catch a
 * missing native module (un-rebuilt binary) and degrade to the device voice instead of crashing.
 */

const SAMPLE_RATE = 24000; // Kokoro output rate

// A short tail of silence appended to every clip. The queue plays sentences back-to-back with no
// inserted gap and Kokoro leaves little end-silence of its own, so without this they run together.
const INTER_SENTENCE_SILENCE_MS = 300;
const INTER_SENTENCE_SILENCE_FRAMES = Math.round((SAMPLE_RATE * INTER_SENTENCE_SILENCE_MS) / 1000);

type Voice = 'heart' | 'river' | 'sarah' | 'adam' | 'michael' | 'santa';
const VOICES = models.text_to_speech.kokoro.en_us;

function voiceConfig(voice: string) {
  const key = (voice in VOICES ? voice : 'heart') as Voice;
  return VOICES[key]();
}

export default function KokoroInner({ files }: { files?: Record<string, string> }) {
  const voice = useEnvStore((s) => s.kokoroVoice);
  const config = React.useMemo(() => {
    const original = voiceConfig(voice);
    if (!files) return original;
    const local = (source: unknown) => {
      const name = String(source).split('/').pop()!;
      const path = files[name];
      if (!path) throw new Error(`Download Kokoro again: missing ${name}`);
      return path;
    };
    return {
      ...original,
      model: {
        ...original.model,
        durationPredictorSource: local(original.model.durationPredictorSource),
        synthesizerSource: local(original.model.synthesizerSource),
      },
      voiceSource: local(original.voiceSource),
      phonemizerConfig: {
        ...original.phonemizerConfig,
        taggerSource: local(original.phonemizerConfig.taggerSource),
        lexiconSource: local(original.phonemizerConfig.lexiconSource),
        neuralModelSource: local(original.phonemizerConfig.neuralModelSource),
      },
    };
  }, [voice, files]);
  const tts = useTextToSpeech(config);

  // The handle is published once but must read the LATEST hook state, so mirror it into a ref.
  const ttsRef = React.useRef(tts);
  ttsRef.current = tts;

  const ctxRef = React.useRef<AudioContext | null>(null);
  const sourceRef = React.useRef<AudioBufferSourceNode | null>(null);

  // Mirror load/download state into the bridge so Settings can show progress.
  React.useEffect(() => {
    kokoroBridge.setStatus({
      isReady: tts.isReady,
      downloadProgress: tts.downloadProgress,
      error: tts.error ? String(tts.error.message ?? tts.error) : null,
    });
  }, [tts.isReady, tts.downloadProgress, tts.error]);

  // Publish the imperative handle for KokoroTts. Set once; its methods read live refs.
  React.useEffect(() => {
    const getCtx = () => (ctxRef.current ??= new AudioContext({ sampleRate: SAMPLE_RATE }));
    const forward = oneAtATime(
      (text: string, speed?: number) => ttsRef.current.forward({ text, speed }),
      () => ttsRef.current.isGenerating
    );

    kokoroBridge.setHandle({
      isReady: () => ttsRef.current.isReady,
      downloadProgress: () => ttsRef.current.downloadProgress,
      forward,
      play: (wave) =>
        new Promise<void>((resolve, reject) => {
          try {
            const ctx = getCtx();
            // Pad the clip with trailing silence so sentences keep a natural gap. The extra frames
            // stay zero (silence), and they double as slack against `onEnded` firing a hair early —
            // the clip then resolves inside the silence rather than clipping a real word.
            const frames = wave.length + INTER_SENTENCE_SILENCE_FRAMES;
            const buffer = ctx.createBuffer(1, frames, SAMPLE_RATE);
            buffer.getChannelData(0).set(wave);
            const source = ctx.createBufferSource();
            source.buffer = buffer;
            source.connect(ctx.destination);
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              resolve();
            };
            source.onEnded = finish;
            sourceRef.current = source;
            source.start();
            // Backstop in case `onEnded` doesn't fire: resolve just past the padded clip length.
            const ms = (frames / SAMPLE_RATE) * 1000 + 250;
            setTimeout(finish, ms);
          } catch (error) {
            reject(error);
          }
        }),
      stopPlayback: () => {
        try {
          sourceRef.current?.stop();
        } catch {
          // nothing playing
        }
        sourceRef.current = null;
      },
    });
    kokoroBridge.setStatus({ available: true, error: null });

    return () => {
      try {
        sourceRef.current?.stop();
      } catch {
        // ignore
      }
      void ctxRef.current?.close();
      ctxRef.current = null;
      kokoroBridge.setHandle(null);
      kokoroBridge.setStatus({ available: false, isReady: false });
    };
  }, []);

  // Warm up the graph the moment the model is ready, so the FIRST real reply doesn't pay
  // executorch's cold-start cost — the first `forward()` lazily allocates buffers and builds
  // the XNNPACK graph, which lands as a multi-second delay on the very first spoken sentence.
  // One throwaway synth (discarded, never played) absorbs that cost up front. Errors are
  // ignored: a failed warm-up just means the first real utterance pays the cost as before.
  // Re-arms whenever the model reloads (e.g. a voice change flips `isReady` false→true). Goes
  // through the handle so it takes its turn with real replies (see oneAtATime), which is why it
  // sits after the effect that publishes the handle.
  const warmedRef = React.useRef(false);
  React.useEffect(() => {
    if (!tts.isReady) {
      warmedRef.current = false;
      return;
    }
    if (warmedRef.current) return;
    warmedRef.current = true;
    void kokoroBridge
      .getHandle()
      ?.forward('Hi', 1)
      .catch(() => {});
  }, [tts.isReady]);

  return null;
}
