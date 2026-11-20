export { handleCandidates } from '@lucidity/shared';

/** Quiet time after a dismissal before the sheet may offer itself again. */
export const HANDLE_PROMPT_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
/** After this many dismissals it only opens when asked for. */
export const HANDLE_PROMPT_MAX_DISMISSALS = 3;
/** The save shows the orb for at least this long, however fast the request was. */
export const HANDLE_SAVE_MIN_MS = 2000;
/** How long "You're @handle" stays up before the sheet closes itself. */
export const HANDLE_DONE_MS = 1200;

/** Whether the sheet may open on its own. Opening it from a button ignores all of this. */
export function shouldOfferHandle(state: {
  hasHandle: boolean;
  hasOnboarded: boolean;
  shownThisSession: boolean;
  dismissCount: number;
  lastDismissedAt: number | null;
  now: number;
}): boolean {
  if (state.hasHandle || !state.hasOnboarded || state.shownThisSession) return false;
  if (state.dismissCount >= HANDLE_PROMPT_MAX_DISMISSALS) return false;
  if (state.lastDismissedAt === null) return true;
  return state.now - state.lastDismissedAt >= HANDLE_PROMPT_INTERVAL_MS;
}
