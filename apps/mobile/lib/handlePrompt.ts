import { HANDLE_MAX_LENGTH, HANDLE_MIN_LENGTH, isReservedHandle } from '@lucidity/shared';

/** Quiet time after a dismissal before the sheet may offer itself again. */
export const HANDLE_PROMPT_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
/** After this many dismissals it only opens when asked for. */
export const HANDLE_PROMPT_MAX_DISMISSALS = 3;
/** The save shows the orb for at least this long, however fast the request was. */
export const HANDLE_SAVE_MIN_MS = 2000;
/** How long "You're @handle" stays up before the sheet closes itself. */
export const HANDLE_DONE_MS = 1200;

const clean = (part: string) =>
  part
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '');

const fits = (handle: string) =>
  handle.length >= HANDLE_MIN_LENGTH &&
  handle.length <= HANDLE_MAX_LENGTH &&
  !/^_+$/.test(handle) &&
  !isReservedHandle(handle);

/**
 * Handles worth offering, best first: the first name, then first and last name together,
 * then the email's local part, then the first of those with a short number.
 */
export function handleCandidates(person: { name?: string | null; email?: string | null }): string[] {
  const words = (person.name ?? '').trim().split(/\s+/).map(clean).filter(Boolean);
  const first = words[0] ?? '';
  const last = words.length > 1 ? words[words.length - 1]! : '';
  const local = clean((person.email ?? '').split('@')[0]?.split('+')[0] ?? '');
  const bases = [first, first && last ? first + last : '', local].map((h) =>
    h.slice(0, HANDLE_MAX_LENGTH),
  );
  const numbered = bases
    .filter(fits)
    .slice(0, 1)
    .flatMap((base) => [2, 3, 4].map((n) => base.slice(0, HANDLE_MAX_LENGTH - 1) + n));
  return Array.from(new Set([...bases, ...numbered].filter(fits)));
}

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
