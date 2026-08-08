import * as React from 'react';
import { Image, Text as UIText } from '@expo/ui/swift-ui';
import {
  frame,
  font,
  foregroundStyle,
  backgroundOverlay,
  clipShape,
  resizable,
} from '@/lib/ui/modifiers';
import { useRemoteImageUri } from '@/hooks/useRemoteImageUri';

/**
 * An avatar: the person's photo when they have one, initials-in-a-circle otherwise.
 *
 * The photo path exists because @expo/ui's `Image` takes no remote URL — only
 * `systemName`, `assetName`, or `uiImage` (a local file). `useRemoteImageUri` bridges
 * that by caching the URL to disk first; the comment rows in GlobalTaskSheet had been
 * doing this all along. I initially concluded remote avatars were impossible here and
 * was wrong, so this is worth stating plainly: they work, via that hook.
 *
 * Initials are not merely a fallback — the social concept mockup uses monograms
 * throughout ("M" for Maya Rao), so they're the intended look for anyone without a
 * picture, and they can't fail to load or pop in late.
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
 *  reasonably spread, not cryptographic.
 *
 *  Exported so the plain-React-Native twin (`RNMonogram`) gives the same person the
 *  same colour. A SwiftUI view outside a `<Host>` red-screens the app, so any screen
 *  built from RN views needs the twin rather than this component — and two different
 *  palettes would undo the whole point of a monogram being recognisable. */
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

export function Monogram({
  name,
  handle,
  avatarUrl,
  size = 38,
}: {
  name?: string | null;
  handle?: string | null;
  /** Remote photo. Cached to a local file before SwiftUI can draw it; while that's in
   *  flight (or if it fails) the initials show, so there's never an empty hole. */
  avatarUrl?: string | null;
  size?: number;
}) {
  // Key on the handle when there is one: a display name can change, and the colour
  // shouldn't move when someone edits theirs.
  const key = (handle ?? name ?? '?').toLowerCase();
  const initials = initialsFor(name, handle);
  const photo = useRemoteImageUri(avatarUrl);

  if (photo) {
    return (
      <Image
        uiImage={photo}
        modifiers={[
          resizable(),
          frame({ width: size, height: size }),
          clipShape('circle'),
        ]}
      />
    );
  }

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
