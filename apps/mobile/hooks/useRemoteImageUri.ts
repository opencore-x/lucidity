import * as React from 'react';
import { Asset } from 'expo-asset';

/**
 * Caches a remote image URL to a local file and returns its `file://` uri.
 *
 * @expo/ui's native `Image` renders local files only (`uiImage`), so a remote avatar has
 * to be downloaded before SwiftUI can draw it. `expo-asset` dedupes by URL, so the same
 * author appearing in twenty rows downloads once.
 *
 * Returns null while loading and on failure, which callers should treat as "no photo" and
 * fall back to something that always renders — not as an error worth surfacing. A missing
 * avatar is not a problem the user can act on.
 *
 * Lifted out of GlobalTaskSheet, where it lived as a private function and had already
 * been proving this works for comment authors. Worth knowing it exists: its absence is
 * easy to assume from @expo/ui's Image types, which offer no remote-URL prop at all.
 */
export function useRemoteImageUri(url: string | null | undefined): string | null {
  const [uri, setUri] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!url) {
      setUri(null);
      return;
    }
    let active = true;
    Asset.fromURI(url)
      .downloadAsync()
      .then((a) => {
        if (active) setUri(a.localUri ?? null);
      })
      .catch(() => {
        if (active) setUri(null);
      });
    return () => {
      active = false;
    };
  }, [url]);

  return uri;
}
