import * as React from 'react';
import { Asset } from 'expo-asset';

/**
 * Resolves a bundled `expo-asset` module to a local `file://` uri.
 *
 * @expo/ui's native `Image` takes a SF Symbol name, an asset-catalog name, or a local
 * file (`uiImage`) — a `require`d PNG is none of those until it has been unpacked to
 * disk, which is asynchronous in development where the packager serves it over HTTP.
 * `expo-asset` dedupes by module, so the same artwork used twice downloads once.
 *
 * Returns null until it lands. Callers should render nothing rather than a placeholder:
 * on a device the asset is already local and resolves on the first frame.
 *
 * The remote twin is `useRemoteImageUri`, which does the same for a URL.
 */
export function useLocalAssetUri(asset: Asset): string | null {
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
