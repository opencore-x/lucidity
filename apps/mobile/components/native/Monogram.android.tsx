/**
 * Android twin of the SwiftUI `Monogram`.
 *
 * `RNMonogram` already exists as the React Native rendering of the same thing, written
 * because the SwiftUI one red-screens when mounted outside a `<Host>` and chat rows are
 * plain RN. It shares `colorFor` and `initialsFor` with the SwiftUI version, which is
 * the whole point: a person keeps the same colour and initials wherever they appear.
 *
 * So the Android twin is that component under the SwiftUI one's name. The props match
 * except for the default size, which the SwiftUI one puts at 38, so it is repeated here
 * rather than inherited from RNMonogram's own 30.
 *
 * `colorFor` and `initialsFor` are re-exported because callers import them from this module,
 * and on Android this file is the module. They come from the neutral `monogramIdentity`, NOT
 * from './Monogram', which on Android resolves back to this file.
 */
import { RNMonogram } from '@/components/native/RNMonogram';

export * from '@/components/native/monogramIdentity';

export function Monogram({
  name,
  handle,
  avatarUrl,
  size = 38,
}: {
  name?: string | null;
  handle?: string | null;
  avatarUrl?: string | null;
  size?: number;
}) {
  return <RNMonogram name={name} handle={handle} avatarUrl={avatarUrl} size={size} />;
}
