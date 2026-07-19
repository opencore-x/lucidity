import * as React from 'react';
import { Asset } from 'expo-asset';

// The GitHub mark is already bundled (the sign-in buttons use it too). @expo/ui's Image renders a
// LOCAL file URI via `uiImage`, never a require()'d module, so resolve each asset to its localUri
// once. Black mark on a light appearance, white on a dark one — same swap as social-connections.tsx.
// Both are 120×120 (a 4× render of the old 30px asset) so they stay crisp at retina density.
//
// There used to be a third, pre-recolored yellow mark: the glyph can't be tinted at render time (a
// uiImage loads in original rendering mode, so `color` / `foregroundStyle` are no-ops on it — those
// only tint template SF Symbols), so signalling an open PR meant swapping the whole asset. The
// signal now rides the session-actions fab's `ellipsis`, which IS a template symbol and tints for
// free, so the recolor is gone.
const markLight = Asset.fromModule(require('@/assets/images/github-mark.png'));
const markDark = Asset.fromModule(require('@/assets/images/github-mark-white.png'));

/** Side of the octocat inside a menu row. Deliberately under the ~17pt the SF Symbols beside it
 *  render at: the mark is a filled silhouette with no interior whitespace, so it carries far more
 *  ink than a stroked glyph and reads oversized at a matched box. The old fab had the opposite
 *  problem — alone in a 56pt circle it looked small, and wanted 32. */
export const MARK_SIZE = 14;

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
