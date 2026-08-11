import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import * as SecureStore from 'expo-secure-store';

// expo-secure-store adapter for zustand's persist middleware (async getItem/setItem).
const secureStorage = {
  getItem: (name: string) => SecureStore.getItemAsync(name),
  setItem: (name: string, value: string) => SecureStore.setItemAsync(name, value),
  removeItem: (name: string) => SecureStore.deleteItemAsync(name),
};

/**
 * How few slots the bar may be left with.
 *
 * Two rather than one because a single destination beside the chevron doesn't read as a tab bar —
 * it reads as a button someone forgot to remove. Nothing is lost below this: everything off the bar
 * keeps a row in the overflow menu, so the floor is about the bar making sense, not about reach.
 */
export const MIN_BAR_SLOTS = 2;

/**
 * How many slots fit before the row stops being touchable.
 *
 * `computeSlotGeometry` will happily space any number — the constraint is the thumb, not the maths.
 * Five destinations plus the trigger splits PILL_WIDTH six ways and puts each zone under the 44pt
 * Apple asks for, so this is the last count where every slot is still comfortably hittable.
 */
export const MAX_BAR_SLOTS = 5;

interface NavPrefsState {
  /**
   * The destinations on the tab bar, in bar order, by `TabDestination.key`.
   *
   * Ordered rather than a set of "hidden" flags, because the order IS the preference — someone who
   * reaches for Search more than Chat wants it nearer their thumb, and that can't be expressed by
   * turning things off. Anything applicable but absent from this list gets a row in the overflow
   * menu, so this decides where a destination lives rather than whether it exists.
   *
   * Not validated against the catalog here: `useTabSlots` resolves keys and drops any it doesn't
   * recognise, which is also what makes a destination safe to rename or retire — a stale key in
   * someone's stored list becomes a no-op instead of an empty slot.
   *
   * Code is absent by default, because most people are not here to drive a terminal. Team is
   * present but only surfaces once you're actually in an organization (`needsOrg`), so it appears
   * the day it starts meaning something. Only affects a FRESH install: persist restores whatever
   * is already stored, so anyone who has run the app keeps the bar they have.
   */
  barSlots: string[];
  /** Replace the whole list — what the editor's drag-reorder commits. Clamped to MAX_BAR_SLOTS. */
  setBarSlots: (keys: string[]) => void;
  /** Move a destination onto the bar, at the end. No-op once the bar is full. */
  addSlot: (key: string) => void;
  /** Move a destination off the bar and into the menu. No-op at MIN_BAR_SLOTS. */
  removeSlot: (key: string) => void;
  /** On the bar → off it, and back. The switch in the editor. */
  toggleSlot: (key: string) => void;

  /**
   * Whether the one-time welcome has been through.
   *
   * Per DEVICE rather than per account, deliberately: what it sets is per-device
   * (which tabs are on the bar, whether notifications are allowed), so a flag that
   * lived on the user row would mean a second phone silently inherits choices made
   * on the first and never gets asked. The cost is being asked again after a
   * reinstall, which is the right way round — the questions are about this phone.
   */
  hasOnboarded: boolean;
  completeOnboarding: () => void;

  /**
   * Whether the stored preferences have actually come back from SecureStore yet.
   *
   * `persist` over an async storage rehydrates a tick or two AFTER the first render, so until this
   * flips every field above is still its default — `hasOnboarded` reads false for someone who
   * onboarded months ago, and `barSlots` reads the default bar rather than theirs. Anything that
   * makes a DECISION from this store has to wait for it.
   *
   * That is not theoretical: `(tabs)/_layout` redirects to /welcome on `!hasOnboarded`, so without
   * this guard a cold start could bounce into onboarding and the "Do you write code?" toggle would
   * then flip Code OFF for someone who already had it on — a stale read silently rewriting the bar.
   */
  hasHydrated: boolean;
}

export const DEFAULT_BAR_SLOTS = ['dash', 'chat', 'search', 'team'];

/**
 * v0 stored `hiddenTabRoutes` — expo-router segments that were switched OFF, against a bar order
 * fixed in code. v1 stores the bar itself, in order, by destination key.
 *
 * The migration has to invert the sense and supply the order the old shape left implicit, which is
 * the order `TAB_DESTINATIONS` happened to be written in. Kept as its own list rather than imported
 * from the hook: this is a description of what v0 meant, and it must not move when the catalog does.
 */
const V0_ORDER: readonly { key: string; route: string }[] = [
  { key: 'dash', route: '(dashboard)' },
  { key: 'code', route: '(code)' },
  { key: 'chat', route: '(chat)' },
  { key: 'search', route: '(search)' },
  { key: 'team', route: '(team)' },
];

function migrateNavPrefs(persisted: unknown, version: number): Partial<NavPrefsState> {
  const state = (persisted ?? {}) as Record<string, unknown>;
  if (version >= 1) return state as Partial<NavPrefsState>;

  const hidden = Array.isArray(state.hiddenTabRoutes) ? (state.hiddenTabRoutes as string[]) : [];
  return {
    hasOnboarded: state.hasOnboarded === true,
    barSlots: V0_ORDER.filter((d) => !hidden.includes(d.route)).map((d) => d.key),
  };
}

export const useNavPrefsStore = create<NavPrefsState>()(
  persist(
    (set) => ({
      barSlots: DEFAULT_BAR_SLOTS,
      setBarSlots: (keys) =>
        set(() => ({
          // Deduped as well as clamped: the editor commits a reordered copy of its own list, and a
          // duplicate key would render two slots sharing one React key and light both as active.
          barSlots: Array.from(new Set(keys)).slice(0, MAX_BAR_SLOTS),
        })),
      addSlot: (key) =>
        set((s) =>
          s.barSlots.includes(key) || s.barSlots.length >= MAX_BAR_SLOTS
            ? s
            : { barSlots: [...s.barSlots, key] }
        ),
      removeSlot: (key) =>
        set((s) =>
          !s.barSlots.includes(key) || s.barSlots.length <= MIN_BAR_SLOTS
            ? s
            : { barSlots: s.barSlots.filter((k) => k !== key) }
        ),
      toggleSlot: (key) =>
        set((s) => {
          if (s.barSlots.includes(key)) {
            return s.barSlots.length <= MIN_BAR_SLOTS
              ? s
              : { barSlots: s.barSlots.filter((k) => k !== key) };
          }
          return s.barSlots.length >= MAX_BAR_SLOTS ? s : { barSlots: [...s.barSlots, key] };
        }),
      hasOnboarded: false,
      completeOnboarding: () => set({ hasOnboarded: true }),
      hasHydrated: false,
    }),
    {
      name: 'lucidity-nav-prefs',
      storage: createJSONStorage(() => secureStorage),
      version: 1,
      migrate: migrateNavPrefs,
      // Deliberately not persisted — it describes this launch, not the person's preferences. Left
      // in the persisted set it would be restored as `true` before it was true.
      partialize: ({ barSlots, hasOnboarded }) => ({ barSlots, hasOnboarded }),
      // Runs on success AND on failure (a keychain read can fail), and the flag must flip either
      // way: a guard that waits for a rehydrate which never lands is an app that never starts.
      onRehydrateStorage: () => () => {
        useNavPrefsStore.setState({ hasHydrated: true });
      },
    }
  )
);
