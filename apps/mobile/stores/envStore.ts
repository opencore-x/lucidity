import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { HOSTED_API_URL, type WorkspaceMode } from '@lucidity/shared';

export const PROD_API_URL = process.env.EXPO_PUBLIC_HOSTED_API_URL
  || (Constants.expoConfig?.extra?.hostedApiUrl as string | undefined)
  || HOSTED_API_URL;
/** Isolated relay fixtures are opt-in for development bundles only. */
export const ROOM_API_URL = (__DEV__ && process.env.EXPO_PUBLIC_ROOM_API_URL) || PROD_API_URL;
const DEFAULT_DEV_URL = 'http://localhost:3001';

/**
 * The REST API this build talks to, decided at build time and not switchable at runtime.
 *
 * A dev build carries the dev URL from `.env`; a production build carries the production
 * URL. The Lucid room defaults to the hosted relay in both builds. For an isolated
 * development daemon, explicitly set EXPO_PUBLIC_ROOM_API_URL to its matching relay.
 */
/**
 * `process.env` FIRST, and `extra.apiUrl` only as the fallback. Both are build-time, but they
 * are baked by two different builds and they drift.
 *
 * `EXPO_PUBLIC_API_URL` is inlined into the JS bundle by babel every time Metro serves it, so it
 * is whatever the dev server's environment says right now. `Constants.expoConfig` is not: on an
 * Android debug build with no dev-launcher there is no manifest to read, so it comes from the
 * `app.config` asset baked into the APK at native build time and stays there until the next one.
 *
 * Which is how the emulator spent a session dialling `mac-mini.local` — an mDNS name it cannot
 * resolve — while the manifest Metro was serving said `localhost:3001` and the JS bundle it was
 * running had `localhost:3001` inlined twice. Every screen sat on a spinner and it read as the
 * queries being slow. In a release build the two agree, because one build bakes both.
 */
const inlinedUrl = process.env.EXPO_PUBLIC_API_URL;
const nativeUrl = Constants.expoConfig?.extra?.apiUrl as string | undefined;
export const API_URL = inlinedUrl || nativeUrl || DEFAULT_DEV_URL;

interface EnvState {
  /**
   * Where a coding session runs when its repo hasn't been given one explicitly (#121).
   *
   * A DEFAULT, never a bulk override: changing it must not reach into repos that already
   * have a live session. Switching a session's workspace ends its conversation, and
   * switching one *into* worktree mode discards what Lucid committed on its `lucid/<repo>`
   * branch — so one tap here could otherwise wipe several sessions at once. Sessions that
   * exist when this changes keep the mode they were running under.
   */
  defaultWorkspaceMode: WorkspaceMode;
  /** Voice mode (M8): the opt-in toggle on the Ask Lucid chat. On → mic push-to-talk for
   *  input and spoken replies. Persisted so it survives a relaunch. */
  voiceMode: boolean;
  /** Whether the "Tap to stop" hint under the voice waveform has been earned out. The waveform has
   *  no buttons — stopping and cancelling are both gestures — so the first session needs a cue.
   *  Set the first time a capture is stopped, and the hint never comes back. */
  voiceHintSeen: boolean;
  /** Whether the "even fast models take a moment" line has been shown once. Only surfaces when a
   *  voice turn drags while Lucid is already on a fast (Haiku-class) model — nothing to switch to,
   *  so it just sets expectations, and only the first time. */
  slowVoiceNudgeSeen: boolean;
  /** Kokoro TTS speed hint, 0.1–1.0 (mapped to Kokoro's speed; ~0.5 is natural). */
  speechRate: number;
  /** Whether the on-device Kokoro voice is downloaded/enabled (#293). Kokoro is the only reply
   *  voice — the robotic Apple/`expo-speech` voice was removed. Off → replies aren't spoken until
   *  the user downloads Kokoro (~300 MB, once). Gates mounting/downloading so we never pull the
   *  model unprompted. */
  kokoroEnabled: boolean;
  /** Android opt-in is independent from restored iOS preferences. */
  androidKokoroEnabled: boolean;
  /** Selected Kokoro en_us voice (heart/river/sarah/adam/michael/santa). */
  kokoroVoice: string;
  /** Selected downloadable on-device STT model id (#295/#296), or null for the Apple default. */
  sttModelId: string | null;
  /**
   * What the Lucid button does. `ask` opens the voice overlay and talks to Lucid on your computer;
   * `act` opens the small Act pill, which carries out quick instructions in the app itself.
   */
  voiceTarget: 'ask' | 'act';
  autoHandoffTrial: boolean;
  setAutoHandoffTrial: (enabled: boolean) => void;
  setDefaultWorkspaceMode: (defaultWorkspaceMode: WorkspaceMode) => void;
  setVoiceMode: (voiceMode: boolean) => void;
  setVoiceHintSeen: (voiceHintSeen: boolean) => void;
  setSlowVoiceNudgeSeen: (slowVoiceNudgeSeen: boolean) => void;
  setSpeechRate: (speechRate: number) => void;
  setAndroidKokoroEnabled: (enabled: boolean) => void;
  setKokoroEnabled: (kokoroEnabled: boolean) => void;
  setKokoroVoice: (kokoroVoice: string) => void;
  setSttModelId: (sttModelId: string | null) => void;
  setVoiceTarget: (voiceTarget: 'ask' | 'act') => void;
  /** The base URL for the API client. Fixed by the build; kept as a function so the
   *  many existing call sites don't have to change shape. */
  apiUrl: () => string;
}

// expo-secure-store adapter for zustand's persist middleware (async getItem/setItem).
const secureStorage = {
  getItem: (name: string) => SecureStore.getItemAsync(name),
  setItem: (name: string, value: string) => SecureStore.setItemAsync(name, value),
  removeItem: (name: string) => SecureStore.deleteItemAsync(name),
};

export const useEnvStore = create<EnvState>()(
  persist(
    (set, get) => ({
      // The checkout, out of the box: the repos a new user has are the ones they're already
      // working in, so a turn should pick up the branch and the uncommitted work they left
      // there. Safe as a default because an in-place turn doesn't commit — it parks an undo
      // point under `refs/lucid/` and leaves the tree dirty to review. A daemon that sets
      // `allowInPlace: false` still overrides this: `modeFor` downgrades it to worktree.
      defaultWorkspaceMode: 'in-place',
      // The mic lives in the composer by default. It's safe to show always because speaking is
      // per-turn: you only get a spoken reply when you TALK; typing stays silent. Off hides the mic.
      voiceMode: true,
      voiceHintSeen: false,
      slowVoiceNudgeSeen: false,
      speechRate: 0.5,
      kokoroEnabled: false,
      androidKokoroEnabled: false,
      kokoroVoice: 'heart',
      sttModelId: null,
      voiceTarget: 'ask',
      autoHandoffTrial: __DEV__,
      setAutoHandoffTrial: (autoHandoffTrial) => set({ autoHandoffTrial }),
      setDefaultWorkspaceMode: (defaultWorkspaceMode) => set({ defaultWorkspaceMode }),
      setVoiceMode: (voiceMode) => set({ voiceMode }),
      setVoiceHintSeen: (voiceHintSeen) => set({ voiceHintSeen }),
      setSlowVoiceNudgeSeen: (slowVoiceNudgeSeen) => set({ slowVoiceNudgeSeen }),
      setSpeechRate: (speechRate) => set({ speechRate }),
      setAndroidKokoroEnabled: (androidKokoroEnabled) => set({ androidKokoroEnabled }),
      setKokoroEnabled: (kokoroEnabled) => set({ kokoroEnabled }),
      setKokoroVoice: (kokoroVoice) => set({ kokoroVoice }),
      setSttModelId: (sttModelId) => set({ sttModelId }),
      setVoiceTarget: (voiceTarget) => set({ voiceTarget }),
      apiUrl: () => API_URL,
    }),
    {
      name: 'lucidity-env',
      storage: createJSONStorage(() => secureStorage),
      version: 2,
      /**
       * v0 → v1: move installs onto the new `in-place` workspace default. Without this only
       * fresh installs would get it — a persisted `'worktree'` would win forever.
       *
       * A blanket move, because the blob records the VALUE and not whether the user chose it:
       * someone who deliberately picked worktree looks exactly like someone who never opened
       * the setting. That's tolerable exactly once, while the setting is new — it costs a
       * deliberate chooser one trip back to Settings, and per-repo modes are untouched. Don't
       * reach for this shape again; a future default change needs a "user has set this" flag.
       */
      migrate: (persisted, version) => {
        let state = persisted as Partial<EnvState> | undefined;
        if (!state) return state;
        if (version < 1) {
          state = {
            ...state,
            defaultWorkspaceMode: 'in-place' as WorkspaceMode,
          };
        }
        if (version < 2) {
          // v1 → v2: the API-environment switch and the room-follows-environment toggle
          // are gone. Strip them so a persisted blob can't keep pointing an install at a
          // dev URL that no longer exists on this machine.
          const { env, devUrl, developerMode, roomFollowsEnv, ...rest } = state as Record<
            string,
            unknown
          >;
          state = rest as Partial<EnvState>;
        }
        return state;
      },
      // Persist only the user's choices (not the computed getter / actions).
      partialize: (state) => ({
        defaultWorkspaceMode: state.defaultWorkspaceMode,
        voiceMode: state.voiceMode,
        voiceHintSeen: state.voiceHintSeen,
        slowVoiceNudgeSeen: state.slowVoiceNudgeSeen,
        speechRate: state.speechRate,
        kokoroEnabled: state.kokoroEnabled,
        androidKokoroEnabled: state.androidKokoroEnabled,
        kokoroVoice: state.kokoroVoice,
        sttModelId: state.sttModelId,
        voiceTarget: state.voiceTarget,
        autoHandoffTrial: state.autoHandoffTrial,
      }),
    }
  )
);
