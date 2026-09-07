/**
 * The colour and initials a person gets, shared by every rendering of a monogram.
 *
 * In its own module because both `Monogram.android.tsx` and `RNMonogram` need it, and on
 * Android an import of `./Monogram` resolves to the Android twin through Metro's platform
 * extension: the twin would import itself, and RNMonogram would import the twin that renders
 * it. A neutral module has no twin and breaks the cycle.
 *
 * Shared deliberately: the point of a monogram is that the same person is the same colour
 * everywhere, and two palettes would quietly undo that.
 */
const PALETTE = [
  '#0A84FF', // blue
  '#30D158', // green
  '#FF9F0A', // orange
  '#BF5AF2', // purple
  '#FF375F', // pink
  '#5E5CE6', // indigo
  '#64D2FF', // teal
  '#FFD60A', // yellow
] as const;

export function colorFor(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i += 1) {
    h = (h * 31 + key.charCodeAt(i)) | 0;
  }
  return PALETTE[Math.abs(h) % PALETTE.length]!;
}

/**
 * Up to two initials from a display name, falling back to the handle.
 *
 * "Priya Sharma" → PS, "Maya Rao" → MR, "ankit" → A. Filters out empty segments so a
 * double space or a trailing space can't produce an empty second initial.
 */
export function initialsFor(name?: string | null, handle?: string | null): string {
  const source = (name ?? '').trim() || (handle ?? '').trim();
  if (!source) return '?';
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0]!.slice(0, 1).toUpperCase();
  return (parts[0]!.slice(0, 1) + parts[parts.length - 1]!.slice(0, 1)).toUpperCase();
}
