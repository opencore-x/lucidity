import * as React from 'react';
import { Linking } from 'react-native';
import { Asset } from 'expo-asset';
import { Button, Image, Menu } from '@expo/ui/swift-ui';
import { resizable, frame, disabled } from '@/lib/ui/modifiers';
import {
  fabGlass,
  FAB_DIAMETER,
  FAB_ICON_SIZE,
  FAB_SCRIM,
} from '@/components/native/lucidChat';

// The GitHub mark is already bundled (the sign-in buttons use it too). @expo/ui's Image renders a
// LOCAL file URI via `uiImage`, never a require()'d module, so resolve each asset to its localUri
// once. Black mark on the light glass, white on the dark — same swap as social-connections.tsx.
const markLight = Asset.fromModule(require('@/assets/images/github-mark.png'));
const markDark = Asset.fromModule(require('@/assets/images/github-mark-white.png'));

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
 * to the repo's Pull requests / Issues / Project pages — navigating there in the GitHub app is
 * painfully slow. Replaces the old PR-only chip, which vanished whenever a repo had no open PRs, so
 * this is the legitimate always-visible third fab.
 *
 * Pull requests open the in-app list (fast, and every row deep-links to the PR on GitHub); Issues
 * and Project open the web pages, which need the repo's GitHub base URL the daemon derives from its
 * `origin` remote (`base`). Until that arrives — an older daemon, or a repo with no github.com
 * remote — those two are disabled rather than hidden, so the menu keeps a stable shape.
 */
export function GitHubFab({
  base,
  scheme,
  onOpenPrs,
}: {
  /** `https://github.com/owner/repo`, when the repo's `origin` is a github.com remote. */
  base?: string;
  scheme: 'dark' | 'light';
  /** Opens the in-app open-PR list (the Code screen owns the sheet + its data). */
  onOpenPrs: () => void;
}) {
  const markUri = useAssetUri(scheme === 'dark' ? markDark : markLight);
  // The asset is embedded in the app bundle, so localUri usually resolves on the first frame; on
  // the rare frame it doesn't, skip rendering this one fab (the others still show) until it does.
  if (!markUri) return null;
  const open = (path: string) => {
    if (base) void Linking.openURL(`${base}/${path}`);
  };
  return (
    <Menu
      label={
        <Image
          uiImage={markUri}
          modifiers={[
            resizable(),
            frame({ width: FAB_ICON_SIZE, height: FAB_ICON_SIZE }),
            ...fabGlass(FAB_DIAMETER, FAB_SCRIM[scheme]),
          ]}
        />
      }>
      <Button label="Pull requests" systemImage="arrow.triangle.branch" onPress={onOpenPrs} />
      <Button
        label="Issues"
        systemImage="smallcircle.circle"
        modifiers={base ? [] : [disabled(true)]}
        onPress={() => open('issues')}
      />
      <Button
        label="Project"
        systemImage="square.grid.3x1.below.line.grid.1x2"
        modifiers={base ? [] : [disabled(true)]}
        onPress={() => open('projects')}
      />
    </Menu>
  );
}
