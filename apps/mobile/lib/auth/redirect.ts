import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as AuthSession from 'expo-auth-session';

/**
 * Where Clerk's OAuth browser hands control back to the app.
 *
 * The two platforms need different answers and that is not cosmetic. On iOS
 * `makeRedirectUri()` yields the bare `lucidity://`, which works and has been
 * signing people in for months, so it is left exactly as it is. On Android a
 * bare scheme with no path is frequently refused as an intent URI: the Custom
 * Tab closes with `type: 'dismiss'`, Clerk never sees a callback, and the app
 * reports "no session" as though the provider rejected you. Giving it a real
 * path is the fix, and `app/sso-callback.tsx` is the route that receives it.
 *
 * Keep both forms registered in the Clerk dashboard's allowed redirect list, for both apps:
 * `lucidity://` and `lucidity-dev://` (development builds are a separate app, see app.config.ts).
 */
export function ssoRedirectUrl(): string {
  return Platform.OS === 'android'
    ? AuthSession.makeRedirectUri({ scheme: appScheme(), path: 'sso-callback' })
    : AuthSession.makeRedirectUri();
}

/** `lucidity`, or `lucidity-dev` in a development build. */
function appScheme(): string {
  const scheme = Constants.expoConfig?.scheme;
  return (Array.isArray(scheme) ? scheme[0] : scheme) ?? 'lucidity';
}
