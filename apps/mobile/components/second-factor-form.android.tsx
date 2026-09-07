import {
  AuthForm,
  AuthTextField,
  PrimaryButton,
  AuthLink,
  AuthError,
} from '@/components/native/AuthForm';
import { useSignIn } from '@clerk/clerk-expo';
import * as React from 'react';
import { StyleSheet, View } from 'react-native';
import {
  keyboardType,
  textInputAutocapitalization,
  autocorrectionDisabled,
  textContentType,
  submitLabel,
  onSubmit,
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
 * Android twin of the second-factor step.
 *
 * The Clerk half is the iOS file's, verbatim, including the modifier arrays: they are behaviour
 * (which keyboard, what the return key does, what the password manager may fill) and
 * `AuthTextField`'s twin reads exactly the same descriptors the SwiftUI field does. Only the
 * stacks change, since `@expo/ui`'s are SwiftUI.
 *
 * This is what `sign-in-form.android.tsx`'s comment said did not exist. The password path could
 * not complete on this instance because it answers `create` with `needs_second_factor` and there
 * was no step for one; `lib/auth/devTicketSignIn.ts` was the way an emulator got past it, and it
 * still is for the reasons in that file (adb cannot drive a form behind a soft keyboard), but it
 * is no longer covering for a missing screen.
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
      <View style={styles.fields}>
        <AuthTextField
          placeholder={copy.placeholder}
          onTextChange={setCode}
          modifiers={[
            keyboardType(copy.numeric ? 'numeric' : 'default'),
            textInputAutocapitalization('never'),
            autocorrectionDisabled(true),
            textContentType('oneTimeCode'),
            submitLabel('continue'),
            onSubmit(handleSubmit),
          ]}
        />
      </View>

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

const styles = StyleSheet.create({
  fields: { gap: 8 },
});
