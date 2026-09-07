import { create } from 'zustand';

/**
 * Which form the auth sheet is showing. `null` means the sheet is down and the
 * landing hero is all there is.
 */
export type AuthStep =
  | 'sign-in'
  /** Only ever reached from a `needs_second_factor` status. See `second-factor-form.tsx`. */
  | 'second-factor'
  | 'sign-up'
  | 'verify-email'
  | 'forgot-password'
  | 'reset-password';

interface AuthSheetState {
  step: AuthStep | null;
  /** Carried between steps: sign-in prefills forgot-password, sign-up prefills verify. */
  email: string;
  open: (step: AuthStep, email?: string) => void;
  go: (step: AuthStep) => void;
  setEmail: (email: string) => void;
  close: () => void;
}

/**
 * The signed-out forms used to be five routes. They are one bottom sheet now, so
 * something has to hold which one is up and the email they hand each other — that is
 * this store, standing in for the route params the push-based flow was using.
 *
 * Deliberately NOT persisted. Every field here is mid-flow state that would be wrong
 * to restore (a verification code screen for a code that has since expired), and an
 * unpersisted store has none of the first-render-reads-defaults window that
 * `navPrefsStore` needed a `hasHydrated` flag for.
 */
export const useAuthSheetStore = create<AuthSheetState>((set) => ({
  step: null,
  email: '',

  open: (step, email) => set((s) => ({ step, email: email ?? s.email })),
  go: (step) => set({ step }),
  setEmail: (email) => set({ email }),
  close: () => set({ step: null }),
}));
