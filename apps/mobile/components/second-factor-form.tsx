import {
  AuthForm,
  AuthTextField,
  PrimaryButton,
  AuthLink,
  AuthError,
} from '@/components/native/AuthForm';
import { useSignIn } from '@clerk/clerk-expo';
import * as React from 'react';
import { VStack } from '@expo/ui/swift-ui';
import {
  keyboardType,
  textInputAutocapitalization,
  autocorrectionDisabled,
  textContentType,
  submitLabel,
  onSubmit,
  frame,
} from '@/lib/ui/modifiers';
import { useAuthSheetStore } from '@/stores/authSheetStore';
import { useCountdown } from '@/hooks/useCountdown';
import {
  attemptParamsFor,
  pickSecondFactor,
  prepareParamsFor,
  secondFactorCopy,
  signInFollowUp,
  unhandledSecondFactorMessage,
} from '@/lib/auth/signInOutcome';

const RESEND_CODE_INTERVAL_SECONDS = 30;

/**
 * The second-factor step: the one that was missing, and the reason email sign-in could not
 * finish on either platform.
 *
 * This instance answers `signIn.create({ identifier, password })` with `needs_second_factor` and
 * `supported_second_factors: [{ strategy: 'email_code' }]` (verified against the Clerk frontend
 * API directly, so it is the instance and not our code). Nothing in the app handled that, so the
 * form logged the attempt and sat there.
 *
 * IT IS INERT UNTIL CLERK ASKS. There is no setting and no flag: the step is reached only from a
 * `needs_second_factor` status, so turning the requirement off in the Clerk dashboard makes
 * `create` return `complete`, the sign-in form activates the session, and this file never
 * renders.
 *
 * What it does NOT assume is the strategy. `supportedSecondFactors` is what Clerk offered for
 * this person, so the wording, the keyboard, whether a code needs sending and whether "resend"
 * even makes sense all come off the factor (`lib/auth/signInOutcome.ts`). Switch the instance to
 * TOTP or SMS and the same step follows it; hand it a strategy with no code to type and it says
 * so rather than failing quietly.
 */
export function SecondFactorForm() {
  const { signIn, setActive, isLoaded } = useSignIn();
  const go = useAuthSheetStore((s) => s.go);

  /**
   * Read once, at mount, which is exactly when `create` returned it: the sheet mounts each step
   * fresh on `go(...)`. Deliberately not derived on every render: the resource is refreshed in
   * place by `prepareSecondFactor` and `attemptSecondFactor`, and a step whose identity is
   * recomputed from a field that can come back empty mid-flow would swap itself for an apology
   * halfway through being used.
   */
  const [factor] = React.useState(() => pickSecondFactor(signIn?.supportedSecondFactors));
  const [offered] = React.useState(() => signIn?.supportedSecondFactors ?? null);

  const [code, setCode] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const { countdown, restartCountdown } = useCountdown(RESEND_CODE_INTERVAL_SECONDS);

  const copy = factor ? secondFactorCopy(factor) : null;

  /**
   * Ask for the code. `create` coming back `needs_second_factor` sends nobody anything, so
   * without this the field is waiting on a mail that was never posted. Guarded by a ref rather
   * than by the dependency list because those resource fields are rebuilt on every response, so
   * the effect re-runs on its own success.
   */
  const prepared = React.useRef(false);
  React.useEffect(() => {
    if (!isLoaded || !signIn || !factor || prepared.current) return;
    prepared.current = true;
    const params = prepareParamsFor(factor);
    if (!params) return; // TOTP and backup codes are already in their hands.
    signIn.prepareSecondFactor(params).catch((err: unknown) => {
      if (err instanceof Error) setError(err.message);
      else console.error(JSON.stringify(err, null, 2));
    });
  }, [isLoaded, signIn, factor]);

  const handleSubmit = React.useCallback(async () => {
    if (!isLoaded || busy || !factor) return;
    const entered = code.trim();
    if (!entered) {
      setError('Enter the code first.');
      return;
    }
    setBusy(true);
    try {
      const attempt = await signIn.attemptSecondFactor(attemptParamsFor(factor, entered));
      if (attempt.status === 'complete') {
        setError(null);
        // No navigation on the other side of this: Clerk flips `isSignedIn`, the root
        // layout rebuilds, and this screen stops being a route at all.
        await setActive({ session: attempt.createdSessionId });
        return;
      }
      const follow = signInFollowUp(attempt);
      setError(follow.kind === 'message' ? follow.message : unhandledSecondFactorMessage(offered));
    } catch (err) {
      // See https://go.clerk.com/mRUDrIe for more info on error handling
      if (err instanceof Error) setError(err.message);
      else console.error(JSON.stringify(err, null, 2));
    } finally {
      setBusy(false);
    }
  }, [isLoaded, busy, signIn, setActive, code, factor, offered]);

  const onResend = React.useCallback(async () => {
    if (!isLoaded || !factor) return;
    const params = prepareParamsFor(factor);
    if (!params) return;
    try {
      await signIn.prepareSecondFactor(params);
      setError(null);
      restartCountdown();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      else console.error(JSON.stringify(err, null, 2));
    }
  }, [isLoaded, signIn, factor, restartCountdown]);

  const onBack = React.useCallback(() => go('sign-in'), [go]);

  // Reachable two ways, neither of them a bug in this file: a strategy we cannot collect a code
  // for, and a sign-in resource that is no longer in flight (a reload, or a relaunch mid-step).
  if (!factor || !copy) {
    return (
      <AuthForm title="One more step" subtitle="This sign-in can't be finished here.">
        <AuthError message={unhandledSecondFactorMessage(offered)} />
        <AuthLink label="Back to sign in" onPress={onBack} muted />
      </AuthForm>
    );
  }

  return (
    <AuthForm title="Two-step verification" subtitle={copy.subtitle}>
      <VStack spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
        <AuthTextField
          placeholder={copy.placeholder}
          onTextChange={setCode}
          // Values vary with the factor, the array's LENGTH does not. A modifier array that
          // changes length rebuilds the SwiftUI view underneath it, which is how the Squad
          // board's whole RN pile went missing; nothing here needs to risk it.
          modifiers={[
            keyboardType(copy.numeric ? 'numeric' : 'default'),
            textInputAutocapitalization('never'),
            autocorrectionDisabled(true),
            textContentType('oneTimeCode'),
            submitLabel('continue'),
            onSubmit(handleSubmit),
          ]}
        />
      </VStack>

      <AuthError message={error} />

      <PrimaryButton label="Continue" busyLabel="Verifying…" busy={busy} onPress={handleSubmit} />

      {copy.resendable ? (
        <AuthLink
          label={countdown > 0 ? `Resend code (${countdown})` : "Didn't get it? Resend"}
          onPress={countdown > 0 ? noop : onResend}
          muted
        />
      ) : null}

      <AuthLink label="Back to sign in" onPress={onBack} muted />
    </AuthForm>
  );
}

function noop() {}
