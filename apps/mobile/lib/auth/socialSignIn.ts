import type { StartSSOFlowParams, StartSSOFlowReturnType } from '@clerk/clerk-expo';
import { ssoFollowUp } from './signInOutcome';

export type SocialStrategy = Extract<
  StartSSOFlowParams['strategy'],
  'oauth_apple' | 'oauth_google' | 'oauth_github'
>;

export const SOCIAL_PROVIDER_NAMES: Record<SocialStrategy, string> = {
  oauth_apple: 'Apple',
  oauth_google: 'Google',
  oauth_github: 'GitHub',
};

type State = { activeProvider: SocialStrategy | null; error: string | null };
type StartFlow = (params: StartSSOFlowParams) => Promise<StartSSOFlowReturnType>;

/** Never put native exception stacks or Clerk parameter errors on the login page. */
export function socialSignInErrorMessage(error: unknown, provider: SocialStrategy): string {
  const details =
    error && typeof error === 'object'
      ? (error as {
          code?: string;
          message?: string;
          errors?: { code?: string; message?: string; meta?: { paramName?: string } }[];
        })
      : {};
  const message = typeof details.message === 'string' ? details.message : '';
  if (
    /WebBrowserAlreadyOpen|WEB_BROWSER_ALREADY_OPEN|already open/i.test(
      `${details.code ?? ''} ${message}`
    )
  ) {
    return 'Close the other sign-in window, then try again.';
  }
  if (
    /allowed values.*strategy/i.test(message) ||
    (Array.isArray(details.errors) &&
      details.errors.some((item) => item?.meta?.paramName === 'strategy'))
  ) {
    return `${SOCIAL_PROVIDER_NAMES[provider]} sign-in is unavailable right now. Try another option or use email.`;
  }
  if (/network|fetch failed|offline/i.test(`${details.code ?? ''} ${message}`)) {
    return 'Could not connect. Check your internet connection and try again.';
  }
  return `Could not sign in with ${SOCIAL_PROVIDER_NAMES[provider]}. Please try again or use email.`;
}

/**
 * One owner for the app's native authentication browser, including the network request before
 * it opens and session activation afterwards. The lock changes synchronously, so two taps in
 * the same render (or a remounted landing) cannot start competing Clerk/browser flows.
 */
export function createSocialSignInController(resetBrowser?: () => void) {
  let state: State = { activeProvider: null, error: null };
  const listeners = new Set<() => void>();
  const update = (next: State) => {
    state = next;
    listeners.forEach((listener) => listener());
  };

  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async start(
      strategy: SocialStrategy,
      startFlow: StartFlow,
      redirectUrl: string,
      onSecondFactor: () => void
    ) {
      if (state.activeProvider) return;
      update({ activeProvider: strategy, error: null });
      try {
        // iOS can retain an orphaned ASWebAuthenticationSession. Only its current owner can
        // clear it, before starting a new flow. Never dismiss in an unmount cleanup: activating
        // the session can unmount the landing while Clerk is still finishing successfully.
        resetBrowser?.();
        const result = await startFlow({ strategy, redirectUrl });
        const follow = ssoFollowUp(result);
        if (follow.kind === 'done') {
          await result.setActive?.({ session: result.createdSessionId });
        } else if (follow.kind === 'second-factor') {
          onSecondFactor();
        } else if (follow.kind === 'message') {
          update({ activeProvider: strategy, error: follow.message });
        }
        // Closing the provider browser is cancellation, not an error.
      } catch (error) {
        update({ activeProvider: strategy, error: socialSignInErrorMessage(error, strategy) });
      } finally {
        update({ ...state, activeProvider: null });
      }
    },
  };
}
