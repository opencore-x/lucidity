import * as React from 'react';
import { Asset } from 'expo-asset';

// The GitHub mark is already bundled (the sign-in buttons use it too). @expo/ui's Image renders a
// LOCAL file URI via `uiImage`, never a require()'d module, so resolve each asset to its localUri
// once. Black mark on a light appearance, white on a dark one — same swap as social-connections.tsx.
// The mark is 120×120 (a 4× render of the old 30px asset) so it stays crisp at retina density.
//
// There used to be a third, pre-recolored yellow mark: the glyph can't be tinted at render time (a
// uiImage loads in original rendering mode, so `color` / `foregroundStyle` are no-ops on it — those
// only tint template SF Symbols), so signalling an open PR meant swapping the whole asset. The
// signal now rides the session-actions fab's `ellipsis`, which IS a template symbol and tints for
// free, so the recolor is gone.
// These are the padded variants: a 120px mark centred on a 192px transparent canvas. The margin is
// what actually sizes the glyph — see MARK_SIZE. `github-mark{,-white}.png` stay unpadded for the
// sign-in buttons, which are real SwiftUI views and size the mark with a frame like anything else.
const markLight = Asset.fromModule(require('@/assets/images/github-mark-menu.png'));
const markDark = Asset.fromModule(require('@/assets/images/github-mark-menu-white.png'));

/** Share of the padded asset the mark itself occupies (120 of 192). */
const GLYPH_RATIO = 120 / 192;

/** Side of the octocat inside a menu row. Deliberately under the ~17pt the SF Symbols beside it
 *  render at: the mark is a filled silhouette with no interior whitespace, so it carries far more
 *  ink than a stroked glyph and reads oversized at a matched box. The old fab had the opposite
 *  problem — alone in a 56pt circle it looked small, and wanted 32.
 *
 *  This is a target, not a frame. UIKit builds a menu row from an image+title pair and draws the
 *  image at its own icon size, so the SwiftUI frame is ignored — the mark came back at roughly 25pt,
 *  visibly larger than the symbols it sits above, with MARK_SIZE set to 14. The transparent margin
 *  baked into the asset is what brings it down, since it survives any rescale UIKit does. */
export const MARK_SIZE = 14;

/** Frame the menu row asks for. Sized so the glyph inside the padding lands on MARK_SIZE if some
 *  future iOS does honour it — the padding alone would then draw the mark two thirds of the size. */
export const MARK_BOX = Math.round(MARK_SIZE / GLYPH_RATIO);

/**
 * The bundled Octocat as a local file URI, picked for the current appearance — `null` on the rare
 * frame before it resolves, which callers should render around rather than wait on.
 */
export function useGitHubMarkUri(scheme: 'dark' | 'light'): string | null {
  const asset = scheme === 'dark' ? markDark : markLight;
  const [uri, setUri] = React.useState<string | null>(asset.localUri ?? null);
  React.useEffect(() => {
    if (asset.localUri) {
      setUri(asset.localUri);
      return;
    }
    let active = true;
    asset
      .downloadAsync()
      .then((a) => {
        if (active) setUri(a.localUri ?? a.uri);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [asset]);
  return uri;
}
