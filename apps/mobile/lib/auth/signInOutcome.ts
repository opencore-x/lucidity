import type { useSignIn, StartSSOFlowReturnType } from '@clerk/clerk-expo';

/**
 * Reading what Clerk actually said when a sign-in did not come back `complete`.
 *
 * WHY THIS FILE EXISTS. Every form in the signed-out flow handled exactly one status and threw
 * the rest at `console.error`, so an instance that asks for a second factor produced a button
 * that spun for a second and then sat there saying nothing. That is the worst outcome available:
 * no session, no error, nothing to act on. Everything here turns a status into either a step to
 * go to or a sentence to show.
 *
 * It is a neutral module with no twin of its own, because both `sign-in-form.tsx` and
 * `sign-in-form.android.tsx` need it and a twin cannot import its own base name. Same pattern
 * (and same reason) as `components/native/authTokens.ts`.
 *
 * The types are derived from the hook rather than imported from `@clerk/types`. That package
 * resolves from here today only because pnpm happens to hoist it: it is a dependency of
 * `@clerk/clerk-expo`, not of this app. The last time something leaned on a hoisted copy
 * (`@expo/config-plugins`, in a config plugin) an unrelated `pnpm remove` re-linked the store and
 * broke the iOS build months later. `@clerk/clerk-expo` is declared, so everything below hangs
 * off the one hook the forms already import.
 */
type SignInResource = NonNullable<ReturnType<typeof useSignIn>['signIn']>;
type SignInStatus = SignInResource['status'];
type SignInSecondFactor = NonNullable<SignInResource['supportedSecondFactors']>[number];
type PrepareSecondFactorParams = Parameters<SignInResource['prepareSecondFactor']>[0];
type AttemptSecondFactorParams = Parameters<SignInResource['attemptSecondFactor']>[0];

/**
 * The second factors this app can complete, most-preferred first.
 *
 * All four are a code somebody types, which is the whole reason they are the handled set:
 * `attemptSecondFactor` takes `{ strategy, code }` and nothing else. Clerk also lists
 * `email_link` as a second factor, and that one is genuinely out of reach (no code to collect,
 * it needs a link handler and a poll), so it falls through to an honest message rather than to a
 * step that would only apologise.
 *
 * Order is cost to the person, not preference for a technology. TOTP is already on their phone
 * and needs no round trip; a phone or email code costs a message and a wait; a backup code is
 * spent when it is used, so it is the last thing to ask for.
 */
const HANDLED_STRATEGIES = ['totp', 'phone_code', 'email_code', 'backup_code'] as const;

export type HandledSecondFactor = Extract<
  SignInSecondFactor,
  { strategy: (typeof HANDLED_STRATEGIES)[number] }
>;

/** The best factor we can actually collect out of what Clerk offered, or null if none of them. */
export function pickSecondFactor(
  factors: SignInSecondFactor[] | null | undefined
): HandledSecondFactor | null {
  if (!factors?.length) return null;
  for (const strategy of HANDLED_STRATEGIES) {
    const match = factors.find((f): f is HandledSecondFactor => f.strategy === strategy);
    if (match) return match;
  }
  return null;
}

/** Wording and keyboard for the step, driven by the factor rather than assumed. */
export function secondFactorCopy(factor: HandledSecondFactor): {
  subtitle: string;
  placeholder: string;
  /** Whether there is anything for a "resend" to re-send. See `prepareParamsFor`. */
  resendable: boolean;
  /** Clerk's backup codes are alphanumeric; the other three are digits. A number pad in front
   *  of a backup code is a field you cannot type into, which reads as a broken keyboard. */
  numeric: boolean;
} {
  switch (factor.strategy) {
    case 'email_code':
      return {
        subtitle: `Enter the code we sent to ${factor.safeIdentifier}.`,
        placeholder: 'Verification code',
        resendable: true,
        numeric: true,
      };
    case 'phone_code':
      return {
        subtitle: `Enter the code we texted to ${factor.safeIdentifier}.`,
        placeholder: 'Verification code',
        resendable: true,
        numeric: true,
      };
    case 'totp':
      return {
        subtitle: 'Enter the current code from your authenticator app.',
        placeholder: 'Authenticator code',
        resendable: false,
        numeric: true,
      };
    case 'backup_code':
      return {
        subtitle: 'Enter one of the backup codes you saved when you turned this on.',
        placeholder: 'Backup code',
        resendable: false,
        numeric: false,
      };
  }
}

/**
 * What to say when Clerk asked for a second factor we have no way to collect.
 *
 * It names the strategies rather than apologising in the abstract, because the two ways out are
 * both decisions somebody has to make with that word in hand: enrol a factor this app handles,
 * or build the step for the one they use.
 */
export function unhandledSecondFactorMessage(
  factors: SignInSecondFactor[] | null | undefined
): string {
  const offered = (factors ?? []).map((f) => f.strategy).join(', ');
  return offered
    ? `This account needs a second factor this app can't collect yet (${offered}).`
    : "This account needs a second factor and Clerk didn't say which one.";
}

/**
 * What `prepareSecondFactor` needs, or null when there is nothing to prepare.
 *
 * A code has to be asked for: `signIn.create` returning `needs_second_factor` sends nobody
 * anything, so without this call the step shows a field for a code that was never mailed. TOTP
 * and backup codes are the other way round, already in the person's hands, and calling prepare
 * for them is an error rather than a no-op.
 */
export function prepareParamsFor(factor: HandledSecondFactor): PrepareSecondFactorParams | null {
  switch (factor.strategy) {
    case 'email_code':
      return { strategy: 'email_code', emailAddressId: factor.emailAddressId };
    case 'phone_code':
      return { strategy: 'phone_code', phoneNumberId: factor.phoneNumberId };
    default:
      return null;
  }
}

/**
 * What `attemptSecondFactor` needs. Every branch is `{ strategy, code }` and the switch is only
 * here so the literal type of `strategy` survives: a union-typed discriminant handed to a
 * discriminated-union parameter is not something to leave to inference.
 */
export function attemptParamsFor(
  factor: HandledSecondFactor,
  code: string
): AttemptSecondFactorParams {
  switch (factor.strategy) {
    case 'email_code':
      return { strategy: 'email_code', code };
    case 'phone_code':
      return { strategy: 'phone_code', code };
    case 'totp':
      return { strategy: 'totp', code };
    case 'backup_code':
      return { strategy: 'backup_code', code };
  }
}

/** Either a step to move to, or something to say out loud. */
export type SignInFollowUp =
  | { kind: 'second-factor'; factor: HandledSecondFactor }
  | { kind: 'message'; message: string };

/**
 * What to do with a sign-in attempt that is not `complete`. Call it only in that case: `complete`
 * has a session to activate and no follow-up.
 *
 * Note what this does NOT do, and must not: it never asks whether a second factor is configured,
 * only what this particular attempt came back with. Turning the requirement off in the Clerk
 * dashboard makes `create` return `complete`, this is never reached, and the step never appears.
 */
export function signInFollowUp(attempt: {
  status: SignInStatus;
  supportedSecondFactors: SignInSecondFactor[] | null;
}): SignInFollowUp {
  if (attempt.status === 'needs_second_factor') {
    const factor = pickSecondFactor(attempt.supportedSecondFactors);
    if (factor) return { kind: 'second-factor', factor };
    return {
      kind: 'message',
      message: unhandledSecondFactorMessage(attempt.supportedSecondFactors),
    };
  }
  return { kind: 'message', message: statusMessage(attempt.status) };
}

/**
 * A sentence for a status the flow has no step for. The raw status rides along in every one of
 * them on purpose: whoever meets one of these is going to screenshot it, and the status is the
 * only part of the screen that says what to fix.
 */
function statusMessage(status: SignInStatus): string {
  switch (status) {
    case 'needs_identifier':
      return 'Clerk is still waiting for an email address (needs_identifier). Try again.';
    case 'needs_first_factor':
      return (
        "That password wasn't enough on its own (needs_first_factor). " +
        'Try signing in with Apple, Google or GitHub instead.'
      );
    case 'needs_new_password':
      return (
        'This account has to set a new password before it can sign in (needs_new_password). ' +
        'Use "Forgot your password?" to do that.'
      );
    default:
      return `Sign-in stopped without finishing (Clerk said: ${status ?? 'nothing'}).`;
  }
}

/** Either done, dropped, a step to move to, or something to say out loud. */
export type SsoFollowUp =
  | { kind: 'done' }
  | { kind: 'cancelled' }
  | { kind: 'second-factor' }
  | { kind: 'message'; message: string };

/**
 * The same treatment for the OAuth buttons, which had the identical hole: a `createdSessionId`
 * check and a TODO underneath it, so a provider that signed you in and then met an MFA
 * requirement did nothing at all.
 *
 * `startSSOFlow` hands back the live `signIn` and `signUp` resources alongside the session id, so
 * the second-factor step can pick up from exactly where the browser left off.
 */
export function ssoFollowUp(result: StartSSOFlowReturnType): SsoFollowUp {
  const { createdSessionId, setActive, signIn, signUp, authSessionResult } = result;

  if (createdSessionId && setActive) return { kind: 'done' };

  // Nothing came back at all, which `useSSO` uses to mean Clerk had not finished loading when
  // the button was pressed. Not a failure of the provider, and not worth a red line about one.
  if (!authSessionResult && !signIn && !signUp) {
    return { kind: 'message', message: 'Not quite ready yet. Try that again in a second.' };
  }

  // The browser closed without a callback. On both platforms that is overwhelmingly the person
  // backing out, so it stays silent. An error here would fire every time somebody changed their
  // mind. (Android has a second cause: a redirect URI the system refuses also arrives as
  // `dismiss`. See `lib/auth/redirect.ts`, which is where that is dealt with.)
  if (authSessionResult && authSessionResult.type !== 'success') return { kind: 'cancelled' };

  if (signIn?.status === 'needs_second_factor') {
    const factor = pickSecondFactor(signIn.supportedSecondFactors);
    if (factor) return { kind: 'second-factor' };
    return {
      kind: 'message',
      message: unhandledSecondFactorMessage(signIn.supportedSecondFactors),
    };
  }

  if (signUp?.status === 'missing_requirements') {
    const missing = [...signUp.missingFields, ...signUp.unverifiedFields];
    return {
      kind: 'message',
      message: missing.length
        ? `That provider didn't give us everything a new account needs (${missing.join(', ')}).`
        : "That provider didn't give us everything a new account needs.",
    };
  }

  const said = [
    signIn?.status ? `sign-in ${signIn.status}` : null,
    signUp?.status ? `sign-up ${signUp.status}` : null,
  ]
    .filter(Boolean)
    .join(', ');
  return {
    kind: 'message',
    message: said
      ? `That didn't finish signing you in (${said}).`
      : "That didn't finish signing you in.",
  };
}
