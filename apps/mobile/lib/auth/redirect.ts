import Constants from 'expo-constants';
import * as AuthSession from 'expo-auth-session';

/**
 * Where Clerk's OAuth browser hands control back to the app: `lucidity://sso-callback`, which is
 * also Clerk's own default. It needs the path on both platforms.
 *
 * On iOS the bare `lucidity://` comes back from Clerk as `lucidity:?created_session_id=...`, with
 * no `//`. The browser adds an empty `#` to the end of that redirect (first seen on 2026-09-26),
 * and a URL of that shape has nowhere to keep it, so it arrives as `%23` on the end of
 * `rotating_token_nonce`. Clerk then rejects the nonce with "You are signed out" after it has
 * already created the session. With the path the `#` stays a fragment and the nonce reads clean.
 *
 * On Android a bare scheme is also refused as an intent URI often enough that the Custom Tab
 * closes with `type: 'dismiss'` and Clerk never sees a callback. `app/sso-callback.tsx` is the
 * route that receives the redirect when the system hands it to the app instead.
 *
 * Keep `lucidity://sso-callback` and `lucidity-dev://sso-callback` in the Clerk dashboard's allowed
 * redirect list (development builds are a separate app, see app.config.ts).
 */
export function ssoRedirectUrl(): string {
  return AuthSession.makeRedirectUri({ scheme: appScheme(), path: 'sso-callback' });
}

/** `lucidity`, or `lucidity-dev` in a development build. */
function appScheme(): string {
  const scheme = Constants.expoConfig?.scheme;
  return (Array.isArray(scheme) ? scheme[0] : scheme) ?? 'lucidity';
}
