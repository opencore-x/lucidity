import * as React from 'react';
import { Asset } from 'expo-asset';

// GitHub's own artwork for the Code screen's actions menu: the Octocat for Repository, and
// octicons' git-pull-request for the PR row (octicons is MIT). @expo/ui's Image renders a LOCAL
// file URI via `uiImage`, never a require()'d module, so resolve each asset to its localUri once.
// Dark glyph on a light appearance, white on a dark one — same swap as social-connections.tsx.
//
// A uiImage loads in ORIGINAL rendering mode, so `color` / `foregroundStyle` are no-ops on it —
// those only tint template SF Symbols. That is the whole cost of using real GitHub artwork here:
// the appearance swap has to be done by hand (above), and neither glyph dims when its row is
// disabled the way `smallcircle.circle` on the Issues row does. Repository is the only row that
// ever disables, and it does so with the octocat either way, so nothing regressed by giving the PR
// row the same treatment. It is also why the pre-recolored yellow mark had to exist and then die:
// signalling an open PR meant swapping the whole asset, and that signal now rides the fab's
// `ellipsis`, a template symbol that tints for free.
const octocatLight = Asset.fromModule(require('@/assets/images/github-mark-menu.png'));
const octocatDark = Asset.fromModule(require('@/assets/images/github-mark-menu-white.png'));
const pullRequestLight = Asset.fromModule(require('@/assets/images/octicon-git-pull-request.png'));
const pullRequestDark = Asset.fromModule(
  require('@/assets/images/octicon-git-pull-request-white.png')
);

// Both assets are 192×192 with the glyph centred inside, and that margin is what actually sizes
// them — see MARK_SIZE. The Octocat sits at 120px (62.5%) and the pull request at 131px (68.2%):
// the Octocat is a filled silhouette with no interior whitespace, so it carries far more ink than a
// stroked glyph and reads oversized at a matched box. `github-mark{,-white}.png` stay unpadded for
// the sign-in buttons, which are real SwiftUI views and size the mark with a frame like anything
// else.
const OCTOCAT_RATIO = 120 / 192;

/** Side the Octocat is meant to occupy in a menu row — deliberately under the ~17pt the SF Symbols
 *  beside it render at. The old fab had the opposite problem: alone in a 56pt circle it looked
 *  small, and wanted 32.
 *
 *  This is a target, not a frame. UIKit builds a menu row from an image+title pair and draws the
 *  image at its own icon size, so the SwiftUI frame is ignored — the mark came back at roughly 25pt,
 *  visibly larger than the symbols under it, with this set to 14. The transparent margin baked into
 *  each asset is what brings the glyph down, since it survives whatever rescale UIKit does. */
const MARK_SIZE = 14;

/** Frame a menu row asks for. Sized so the glyph inside the padding lands near MARK_SIZE if some
 *  future iOS does honour it — the padding alone would then draw the mark two thirds of the size. */
export const MARK_BOX = Math.round(MARK_SIZE / OCTOCAT_RATIO);

/** Local file URI for a bundled asset — `null` on the rare frame before it resolves, which callers
 *  should render around rather than wait on. */
function useAssetUri(asset: Asset): string | null {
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

/** The bundled Octocat, picked for the current appearance. */
export function useGitHubMarkUri(scheme: 'dark' | 'light'): string | null {
  return useAssetUri(scheme === 'dark' ? octocatDark : octocatLight);
}

/** Octicons' git-pull-request, picked for the current appearance. */
export function usePullRequestMarkUri(scheme: 'dark' | 'light'): string | null {
  return useAssetUri(scheme === 'dark' ? pullRequestDark : pullRequestLight);
}
