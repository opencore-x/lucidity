import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import type { WorkspaceMode } from '@lucidity/shared';

export const PROD_API_URL = 'https://api.lucidity.my';
const DEFAULT_DEV_URL = 'http://localhost:3001';

export type ApiEnv = 'production' | 'development';

// Seed defaults from the build so existing dev/prod builds behave unchanged until
// the user overrides them: a production build (extra.apiUrl === PROD) defaults to
// Production; any other build (a local dev build) defaults to Development and seeds
// the dev URL from the build's .env. Persisted choices win after hydration.
const buildUrl = Constants.expoConfig?.extra?.apiUrl as string | undefined;
const isProdBuild = buildUrl === PROD_API_URL;

interface EnvState {
  env: ApiEnv;
  devUrl: string;
  /** Gates the developer-only Settings (API environment switch). */
  developerMode: boolean;
  /**
   * The Ask Lucid room is transport infra (like the Clerk key), decoupled from the
   * REST switch: it always dials the prod relay so the phone and the Mac's daemon
   * meet in ONE room, home or away. This override re-couples it to `env` for the
   * rare case of developing the relay code itself against a local API.
   */
  roomFollowsEnv: boolean;
  /** Which ambient-glow animation shows behind the Ask Lucid chat. A key from
   *  GLOW_VARIANTS (`glowVariants.tsx`), or `'none'` to disable. */
  glowStyle: string;
  /** Keep a subtle glow between messages (only affects rest-capable styles like
   *  Soft Radial / Breathing Pulse). Off → the glow only shows while Lucid thinks. */
  glowIdle: boolean;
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
  /** Selected Kokoro en_us voice (heart/river/sarah/adam/michael/santa). */
  kokoroVoice: string;
  /** Selected downloadable on-device STT model id (#295/#296), or null for the Apple default. */
  sttModelId: string | null;
  setEnv: (env: ApiEnv) => void;
  setDevUrl: (devUrl: string) => void;
  setDeveloperMode: (developerMode: boolean) => void;
  setRoomFollowsEnv: (roomFollowsEnv: boolean) => void;
  setGlowStyle: (glowStyle: string) => void;
  setGlowIdle: (glowIdle: boolean) => void;
  setDefaultWorkspaceMode: (defaultWorkspaceMode: WorkspaceMode) => void;
  setVoiceMode: (voiceMode: boolean) => void;
  setVoiceHintSeen: (voiceHintSeen: boolean) => void;
  setSlowVoiceNudgeSeen: (slowVoiceNudgeSeen: boolean) => void;
  setSpeechRate: (speechRate: number) => void;
  setKokoroEnabled: (kokoroEnabled: boolean) => void;
  setKokoroVoice: (kokoroVoice: string) => void;
  setSttModelId: (sttModelId: string | null) => void;
  /** The active base URL for the API client. */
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
      env: isProdBuild ? 'production' : 'development',
      devUrl: isProdBuild ? DEFAULT_DEV_URL : (buildUrl ?? DEFAULT_DEV_URL),
      // Dev builds default to developer mode on (dogfooding); prod builds off until
      // the user opts in. Persisted, so the choice sticks after first launch.
      developerMode: !isProdBuild,
      roomFollowsEnv: false,
      // A soft, rest-capable default so the chat has a gentle ambient glow out of
      // the box; users can switch styles or turn it off in Settings → Chat Glow.
      glowStyle: 'soft',
      glowIdle: true,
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
      kokoroVoice: 'heart',
      sttModelId: null,
      setEnv: (env) => set({ env }),
      setDevUrl: (devUrl) => set({ devUrl }),
      setDeveloperMode: (developerMode) => set({ developerMode }),
      setRoomFollowsEnv: (roomFollowsEnv) => set({ roomFollowsEnv }),
      setGlowStyle: (glowStyle) => set({ glowStyle }),
      setGlowIdle: (glowIdle) => set({ glowIdle }),
      setDefaultWorkspaceMode: (defaultWorkspaceMode) => set({ defaultWorkspaceMode }),
      setVoiceMode: (voiceMode) => set({ voiceMode }),
      setVoiceHintSeen: (voiceHintSeen) => set({ voiceHintSeen }),
      setSlowVoiceNudgeSeen: (slowVoiceNudgeSeen) => set({ slowVoiceNudgeSeen }),
      setSpeechRate: (speechRate) => set({ speechRate }),
      setKokoroEnabled: (kokoroEnabled) => set({ kokoroEnabled }),
      setKokoroVoice: (kokoroVoice) => set({ kokoroVoice }),
      setSttModelId: (sttModelId) => set({ sttModelId }),
      apiUrl: () => (get().env === 'production' ? PROD_API_URL : get().devUrl),
    }),
    {
      name: 'lucidity-env',
      storage: createJSONStorage(() => secureStorage),
      version: 1,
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
        const state = persisted as Partial<EnvState> | undefined;
        if (!state) return state;
        if (version < 1) return { ...state, defaultWorkspaceMode: 'in-place' as WorkspaceMode };
        return state;
      },
      // Persist only the user's choices (not the computed getter / actions).
      partialize: (state) => ({
        env: state.env,
        devUrl: state.devUrl,
        developerMode: state.developerMode,
        roomFollowsEnv: state.roomFollowsEnv,
        glowStyle: state.glowStyle,
        glowIdle: state.glowIdle,
        defaultWorkspaceMode: state.defaultWorkspaceMode,
        voiceMode: state.voiceMode,
        voiceHintSeen: state.voiceHintSeen,
        slowVoiceNudgeSeen: state.slowVoiceNudgeSeen,
        speechRate: state.speechRate,
        kokoroEnabled: state.kokoroEnabled,
        kokoroVoice: state.kokoroVoice,
        sttModelId: state.sttModelId,
      }),
    }
  )
);
