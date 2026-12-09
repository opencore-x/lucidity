import { create } from 'zustand';
import * as FileSystem from 'expo-file-system/legacy';
import { DecisionStateSchema, emptyDecisionState, type DecisionState } from '@lucidity/shared';

/** What the person answered on a set, kept on this phone so leaving a chat loses nothing. */
export interface SavedDecisions {
  state: DecisionState;
  /** The status each task closed from here had, so Reopen can put it back. */
  before: Record<string, string>;
  /** Why a task could not be closed or reopened. */
  failed: Record<string, string>;
  /** The answers have gone to the chat. */
  sent?: boolean;
  /** Something was answered again since they went. */
  unsent?: boolean;
}

export interface DecisionView {
  setId: string;
  /** `back` is the way back to a question after asking about it. */
  mode: 'question' | 'answers' | 'back';
  /** The question showing, or the one `back` returns to. */
  key?: string;
  /** The details of that question are open. */
  detail?: boolean;
}

interface DecisionStore {
  account: string | null;
  hydrated: boolean;
  saved: Record<string, SavedDecisions>;
  /** Which card each conversation is showing. Not saved. */
  views: Record<string, DecisionView | undefined>;
  /** Sets being sent or reopened right now, so a second tap cannot start another run. */
  running: Record<string, boolean>;
  activate: (account: string) => Promise<void>;
  update: (setId: string, change: (saved: SavedDecisions) => SavedDecisions) => void;
  run: (setId: string, work: () => Promise<void>) => Promise<void>;
  show: (conversation: string, view: DecisionView | undefined) => void;
}

const KEPT_SETS = 30;
const emptySaved = (): SavedDecisions => ({ state: emptyDecisionState(), before: {}, failed: {} });
export const savedFor = (saved: Record<string, SavedDecisions>, setId: string): SavedDecisions => saved[setId] ?? NONE;
const NONE = emptySaved();

let writes = Promise.resolve();
const pathFor = (account: string) =>
  `${FileSystem.documentDirectory}decision-marks-${encodeURIComponent(account)}.json`;

export const useDecisionStore = create<DecisionStore>((set, get) => {
  const save = () => {
    const { account, hydrated, saved } = get();
    if (!account || !hydrated) return;
    const path = pathFor(account);
    writes = writes
      .then(async () => {
        await FileSystem.writeAsStringAsync(path + '.tmp', JSON.stringify(saved));
        await FileSystem.moveAsync({ from: path + '.tmp', to: path });
      })
      .catch((error) => console.warn('Could not save decision marks', error));
  };
  return {
    account: null,
    hydrated: false,
    saved: {},
    views: {},
    running: {},
    async activate(account) {
      if (get().account === account) return;
      set({ account, hydrated: false, saved: {}, views: {}, running: {} });
      await writes;
      const saved: Record<string, SavedDecisions> = {};
      try {
        const data = JSON.parse(await FileSystem.readAsStringAsync(pathFor(account))) as Record<string, SavedDecisions>;
        for (const [setId, entry] of Object.entries(data)) {
          const state = DecisionStateSchema.safeParse(entry?.state);
          if (state.success) saved[setId] = { ...emptySaved(), ...entry, state: state.data };
        }
      } catch {
        // No file yet.
      }
      // Marks made while the file was loading win over what was on disk.
      if (get().account === account) set((current) => ({ hydrated: true, saved: { ...saved, ...current.saved } }));
    },
    update(setId, change) {
      const { [setId]: current = emptySaved(), ...others } = get().saved;
      // Most recently touched last, so the oldest sets are the ones dropped.
      const entries = [...Object.entries(others), [setId, change(current)] as const].slice(-KEPT_SETS);
      set({ saved: Object.fromEntries(entries) });
      save();
    },
    async run(setId, work) {
      if (get().running[setId]) return;
      set((current) => ({ running: { ...current.running, [setId]: true } }));
      try {
        await work();
      } finally {
        set((current) => ({ running: { ...current.running, [setId]: false } }));
      }
    },
    show(conversation, view) {
      set((current) => ({ views: { ...current.views, [conversation]: view } }));
    },
  };
});
