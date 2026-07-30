import * as React from 'react';
import { Text as UIText } from '@expo/ui/swift-ui';
import {
  frame,
  font,
  foregroundStyle,
  backgroundOverlay,
  clipShape,
} from '@/lib/ui/modifiers';

/**
 * A initials-in-a-circle avatar.
 *
 * This is the design, not a fallback for a missing photo — the social concept mockup
 * shows monograms throughout ("M" for Maya Rao). Which is fortunate, because @expo/ui's
 * `Image` only accepts `systemName`, `assetName`, or `uiImage` (a LOCAL file uri, whose
 * own docs note it "performs a synchronous read operation that blocks the main thread").
 * There is no remote-URL path at all, so rendering someone's Clerk avatar inside a
 * SwiftUI tree would mean downloading it to disk first and then blocking the main thread
 * once per row. Initials cost nothing and never fail to load.
 *
 * The colour is derived from the handle rather than random or sequential, so the same
 * person is the same colour on every screen and across relaunches — that consistency is
 * most of what makes a monogram recognisable at a glance.
 */

// Deliberately mid-saturation so white initials stay legible on all of them, and no two
// are close enough to confuse at 30pt.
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

/** Stable colour for a key. A tiny FNV-style hash — it only has to be deterministic and
 *  reasonably spread, not cryptographic. */
function colorFor(key: string): string {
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

export function Monogram({
  name,
  handle,
  size = 38,
}: {
  name?: string | null;
  handle?: string | null;
  size?: number;
}) {
  // Key on the handle when there is one: a display name can change, and the colour
  // shouldn't move when someone edits theirs.
  const key = (handle ?? name ?? '?').toLowerCase();
  const initials = initialsFor(name, handle);

  // A single Text carrying its own circular background, rather than a stack over a shape:
  // @expo/ui exposes no Circle view, so the circle comes from `backgroundOverlay` +
  // `clipShape('circle')` on a square frame — which is also how you'd write it in SwiftUI.
  return (
    <UIText
      modifiers={[
        // Scaled off the frame so one component serves a 30pt row and an 86pt profile
        // header without a second size constant to keep in step.
        font({ size: Math.round(size * 0.4), weight: 'semibold' }),
        foregroundStyle('#FFFFFF'),
        frame({ width: size, height: size, alignment: 'center' }),
        backgroundOverlay({ color: colorFor(key) }),
        clipShape('circle'),
      ]}>
      {initials}
    </UIText>
  );
}
