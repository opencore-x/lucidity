import * as React from 'react';
import * as Linking from 'expo-linking';
import { useSignIn } from '@clerk/clerk-expo';

/**
 * Signs in from a Clerk sign-in token delivered by deep link. Development builds only.
 *
 * Driving the real sign-in form on an emulator turns out to be close to impossible, and the
 * failures are all in adb rather than in the app: `input text` injects raw key events, so any
 * string with two r's inside 200ms reloads the bundle unless a field has focus; the soft
 * keyboard is a window uiautomator does not dump, so a tap aimed at the second field lands on
 * a key instead; and BACK closes the sheet rather than the keyboard. On top of that this Clerk
 * instance requires a second factor for password sign-in and the app has no MFA step, so the
 * password path cannot complete at all (see the TODO in `sign-in-form.tsx`).
 *
 * A sign-in token settles all of it. `POST /v1/sign_in_tokens` on the Backend API mints one,
 * `scripts/dev-signin.sh` fires it at the device as `lucidity-dev:///?dev_ticket=...` (the dev app), and the ticket
 * strategy completes in a single call with no factors to satisfy.
 *
 * The ticket rides on the ROOT path with a query parameter rather than on a path of its own.
 * expo-router routes every incoming link, so `lucidity://dev-signin` asked for a screen that
 * does not exist and both platforms landed on "Oops! This screen doesn't exist" with a working
 * session behind it. The root is a real route and a query parameter it ignores costs nothing.
 *
 * Compiled out of production by `__DEV__`, which Metro constant-folds, so neither the listener
 * nor the branch ships. Minting a token needs `CLERK_SECRET_KEY`, so this is no weaker than
 * whoever already holds that key.
 */
export function useDevTicketSignIn() {
  const { signIn, setActive, isLoaded } = useSignIn();

  React.useEffect(() => {
    if (!__DEV__ || !isLoaded || !signIn) return;

    let cancelled = false;

    async function consume(url: string | null) {
      if (cancelled || !url) return;
      const ticket = Linking.parse(url).queryParams?.dev_ticket;
      if (typeof ticket !== 'string' || !ticket) return;
      try {
        const attempt = await signIn!.create({ strategy: 'ticket', ticket });
        if (attempt.status === 'complete') {
          await setActive!({ session: attempt.createdSessionId });
          console.log('[dev-signin] signed in from a ticket');
        } else {
          console.warn('[dev-signin] ticket did not complete:', attempt.status);
        }
      } catch (err) {
        console.warn('[dev-signin] ticket rejected', err);
      }
    }

    // Both halves matter: `getInitialURL` covers a link that launched the app cold, the
    // listener covers one that arrived while it was already running.
    void Linking.getInitialURL().then(consume);
    const sub = Linking.addEventListener('url', ({ url }) => void consume(url));
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [isLoaded, signIn, setActive]);
}
