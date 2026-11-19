import * as React from 'react';
import { Image, Text, View } from 'react-native';
import { colorFor, initialsFor } from '@/components/native/monogramIdentity';

/**
 * `Monogram` for screens built from React Native views rather than SwiftUI.
 *
 * The SwiftUI one red-screens the whole app when it mounts outside a `<Host>` —
 * "A SwiftUI view is being mounted inside a standard UIView" — and a chat thread is
 * a `FlatList` of RN rows, so wrapping each avatar in its own `Host` would mean one
 * SwiftUI host per message.
 *
 * Shares `colorFor` and `initialsFor` with the SwiftUI version deliberately: the
 * point of a monogram is that the same person is the same colour everywhere, and two
 * palettes would quietly undo that.
 */
export function RNMonogram({
  name,
  handle,
  avatarUrl,
  size = 30,
}: {
  name?: string | null;
  handle?: string | null;
  avatarUrl?: string | null;
  size?: number;
}) {
  const initials = initialsFor(name, handle);
  const background = colorFor(handle ?? name ?? '?');
  const [failedUrl, setFailedUrl] = React.useState<string>();

  if (avatarUrl && failedUrl !== avatarUrl) {
    return (
      <Image
        source={{ uri: avatarUrl }}
        onError={() => setFailedUrl(avatarUrl)}
        style={{ width: size, height: size, borderRadius: size / 2 }}
      />
    );
  }

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: background,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      {/* An explicit colour: RN's default Text colour is flat black, not the adaptive
          label, so white here is doing real work rather than restating a default. */}
      <Text style={{ color: '#FFFFFF', fontSize: size * 0.42, fontWeight: '600' }}>{initials}</Text>
    </View>
  );
}
