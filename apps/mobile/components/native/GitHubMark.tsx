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
const inlineOctocatLight = Asset.fromModule(require('@/assets/images/github-mark.png'));
const inlineOctocatDark = Asset.fromModule(require('@/assets/images/github-mark-white.png'));
const pullRequestLight = Asset.fromModule(require('@/assets/images/octicon-git-pull-request.png'));
const pullRequestDark = Asset.fromModule(
  require('@/assets/images/octicon-git-pull-request-white.png')
);

// Both assets are 192×192 with the glyph centred inside, and that margin is what actually sizes
// them — see MARK_SIZE. These two ratios are the only tuning knob either has, and they are measured
// INK, not the image box: `github-mark.png` carries 12px of margin of its own, so the first cut of
// this centred the 120px file and called it 62.5% when the mark was really covering 50%. Against
// the pull request's 68.2% that left the Octocat a third smaller than its neighbour on a device.
//
// As shipped: 109px of ink for the Octocat (56.8%), 115px for the pull request (59.9%) — the
// stroked glyph runs slightly larger because a filled silhouette reads heavier at a matched box.
// Retune by regenerating rather than by editing a number here: crop each source to its alpha
// bounding box, scale that to the ink height you want, and centre it on a 192px transparent canvas.
// `github-mark{,-white}.png` stay unpadded for the sign-in buttons, which are real SwiftUI views
// and size the mark with a frame like anything else.
const OCTOCAT_RATIO = 109 / 192;

/** Side the Octocat is meant to occupy in a menu row. The old fab had the opposite problem: alone
 *  in a 56pt circle it looked small, and wanted 32.
 *
 *  This is a target, not a frame. UIKit builds a menu row from an image+title pair and draws the
 *  image at its own icon size — about 25pt, measured off a device — so the SwiftUI frame is ignored
 *  and the ratios above are what land the glyph here. Confirmed on a device: padding the asset moved
 *  the mark, changing the frame never did. */
const MARK_SIZE = 14;

/** Frame a menu row asks for. Sized so the glyph inside the padding lands near MARK_SIZE if some
 *  future iOS does honour it — the padding alone would then draw the mark two thirds of the size. */
export const MARK_BOX = Math.round(MARK_SIZE / OCTOCAT_RATIO);

/** Local file URI for a bundled asset — `null` on the rare frame before it resolves, which callers
 *  should render around rather than wait on. */
function useAssetUri(asset: Asset): string | null {
  const [resolved, setResolved] = React.useState<{ asset: Asset; uri: string } | null>(null);
  React.useEffect(() => {
    if (asset.localUri) return;
    let active = true;
    asset
      .downloadAsync()
      .then((a) => {
        if (active) setResolved({ asset, uri: a.localUri ?? a.uri });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [asset]);
  return asset.localUri ?? (resolved?.asset === asset ? resolved.uri : null);
}

/** The bundled Octocat, picked for the current appearance. */
export function useGitHubMarkUri(
  scheme: 'dark' | 'light',
  presentation: 'menu' | 'inline' = 'menu'
): string | null {
  const asset =
    presentation === 'inline'
      ? scheme === 'dark'
        ? inlineOctocatDark
        : inlineOctocatLight
      : scheme === 'dark'
        ? octocatDark
        : octocatLight;
  return useAssetUri(asset);
}

/** Octicons' git-pull-request, picked for the current appearance. */
export function usePullRequestMarkUri(scheme: 'dark' | 'light'): string | null {
  return useAssetUri(scheme === 'dark' ? pullRequestDark : pullRequestLight);
}
