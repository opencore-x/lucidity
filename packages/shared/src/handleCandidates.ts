import { HANDLE_MAX_LENGTH, HANDLE_MIN_LENGTH, isReservedHandle } from './constants.js';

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
