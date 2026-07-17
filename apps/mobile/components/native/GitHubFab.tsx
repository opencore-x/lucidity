import * as React from 'react';
import { Linking } from 'react-native';
import { Asset } from 'expo-asset';
import { Button, Image, Menu } from '@expo/ui/swift-ui';
import { resizable, frame, disabled } from '@/lib/ui/modifiers';
import { fabGlass, FAB_DIAMETER, FAB_SCRIM } from '@/components/native/lucidChat';

// The GitHub mark is already bundled (the sign-in buttons use it too). @expo/ui's Image renders a
// LOCAL file URI via `uiImage`, never a require()'d module, so resolve each asset to its localUri
// once. Black mark on the light glass, white on the dark — same swap as social-connections.tsx.
// The yellow mark is our own recolor of the official Invertocat (#FFCC00, alpha preserved): the
// glyph can't be tinted at render time (a uiImage loads in original rendering mode, so `color` /
// `foregroundStyle` are no-ops on it — those only tint template SF Symbols), so an active PR swaps
// in a pre-colored asset instead. Yellow reads on both glass scrims, so it's scheme-independent.
// All three are 120×120 (a 4× render of the old 30px asset) so they stay crisp at retina density.
const markLight = Asset.fromModule(require('@/assets/images/github-mark.png'));
const markDark = Asset.fromModule(require('@/assets/images/github-mark-white.png'));
const markYellow = Asset.fromModule(require('@/assets/images/github-mark-yellow.png'));

// Larger than the shared FAB_ICON_SIZE (24): the octocat is a filled silhouette, so it reads a
// little smaller than the SF Symbols in the other fabs at the same box. Its own size keeps them
// untouched while this glyph fills its glass circle more. The marks are 120×120 (a 4× render of
// the old 30px asset from the official Invertocat), so this stays crisp at retina density.
const MARK_SIZE = 32;

function useAssetUri(asset: Asset): string | null {
  const [uri, setUri] = React.useState<string | null>(asset.localUri ?? null);
  React.useEffect(() => {
    if (uri) return;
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
  }, [asset, uri]);
  return uri;
}

/**
 * The Code tab's always-on GitHub fab: an Octocat glass circle that opens a menu jumping straight
 * to the repo on GitHub — its home, Pull requests, and Issues — because navigating there in the
 * GitHub app is painfully slow. Replaces the old PR-only chip, which vanished whenever a repo had
 * no open PRs, so this is the legitimate always-visible third fab.
 *
 * Repository and Issues open the web pages, which need the repo's GitHub base URL the daemon derives
 * from its `origin` remote (`base`); until that arrives — an older daemon, or a repo with no
 * github.com remote — they're disabled rather than hidden, so the menu keeps a stable shape. Pull
 * requests open the in-app list (fast, and every row deep-links to the PR on GitHub) and, when the
 * current branch has an open PR, name its number and turn the octocat yellow — the signal the old
 * #number chip carried.
 */
export function GitHubFab({
  base,
  scheme,
  branchPrNumber,
  onOpenPrs,
}: {
  /** `https://github.com/owner/repo`, when the repo's `origin` is a github.com remote. */
  base?: string;
  scheme: 'dark' | 'light';
  /** The open PR whose head is the session's branch, if any — turns the octocat yellow and names
   *  the number in the menu, the way the old branch-PR chip showed its #number. */
  branchPrNumber?: number;
  /** Opens the in-app open-PR list (the Code screen owns the sheet + its data). */
  onOpenPrs: () => void;
}) {
  const active = branchPrNumber != null;
  // Warm both the scheme mark and the yellow mark so toggling active never drops a frame (an
  // unresolved uiImage would blank the fab). Both are bundled, so localUri resolves immediately.
  const restUri = useAssetUri(scheme === 'dark' ? markDark : markLight);
  const activeUri = useAssetUri(markYellow);
  const markUri = active ? activeUri : restUri;
  // The asset is embedded in the app bundle, so localUri usually resolves on the first frame; on
  // the rare frame it doesn't, skip rendering this one fab (the others still show) until it does.
  if (!markUri) return null;
  return (
    <Menu
      label={
        <Image
          uiImage={markUri}
          modifiers={[
            resizable(),
            frame({ width: MARK_SIZE, height: MARK_SIZE }),
            ...fabGlass(FAB_DIAMETER, FAB_SCRIM[scheme]),
          ]}
        />
      }>
      <Button
        label="Repository"
        systemImage="chevron.left.forwardslash.chevron.right"
        modifiers={base ? [] : [disabled(true)]}
        onPress={() => base && void Linking.openURL(base)}
      />
      <Button
        label={active ? `Pull requests · #${branchPrNumber}` : 'Pull requests'}
        systemImage="arrow.triangle.branch"
        onPress={onOpenPrs}
      />
      <Button
        label="Issues"
        systemImage="smallcircle.circle"
        modifiers={base ? [] : [disabled(true)]}
        onPress={() => base && void Linking.openURL(`${base}/issues`)}
      />
    </Menu>
  );
}
