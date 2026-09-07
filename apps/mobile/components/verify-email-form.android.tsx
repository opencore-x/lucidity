import {
  AuthForm,
  AuthTextField,
  PrimaryButton,
  AuthLink,
  AuthError,
} from '@/components/native/AuthForm';
import { useSignUp } from '@clerk/clerk-expo';
import * as React from 'react';
import { StyleSheet, View } from 'react-native';
import {
  keyboardType,
  autocorrectionDisabled,
  textContentType,
  submitLabel,
  onSubmit,
} from '@/lib/ui/modifiers';
import { useAuthSheetStore } from '@/stores/authSheetStore';
import { useCountdown } from '@/hooks/useCountdown';

const RESEND_CODE_INTERVAL_SECONDS = 30;

/** Android twin of the email-verification step. Clerk logic, the countdown and the modifier
 *  arrays are the iOS file's; only the stacks are React Native. */
export function VerifyEmailForm() {
  const { signUp, setActive, isLoaded } = useSignUp();
  const email = useAuthSheetStore((s) => s.email);
  const go = useAuthSheetStore((s) => s.go);

  const [code, setCode] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const { countdown, restartCountdown } = useCountdown(RESEND_CODE_INTERVAL_SECONDS);

  const handleSubmit = React.useCallback(async () => {
    if (!isLoaded || busy) return;
    setBusy(true);
    try {
      const attempt = await signUp.attemptEmailAddressVerification({ code });
      if (attempt.status === 'complete') {
        await setActive({ session: attempt.createdSessionId });
        return;
      }
      console.error(JSON.stringify(attempt, null, 2));
    } catch (err) {
      // See https://go.clerk.com/mRUDrIe for more info on error handling
      if (err instanceof Error) setError(err.message);
      else console.error(JSON.stringify(err, null, 2));
    } finally {
      setBusy(false);
    }
  }, [isLoaded, busy, signUp, setActive, code]);

  const onResend = React.useCallback(async () => {
    if (!isLoaded) return;
    try {
      await signUp.prepareEmailAddressVerification({ strategy: 'email_code' });
      restartCountdown();
    } catch (err) {
      if (err instanceof Error) setError(err.message);
      else console.error(JSON.stringify(err, null, 2));
    }
  }, [isLoaded, signUp, restartCountdown]);

  const onBack = React.useCallback(() => go('sign-up'), [go]);

  return (
    <AuthForm
      title="Check your email"
      subtitle={`Enter the code we sent to ${email || 'your email'}.`}>
      <View style={styles.fields}>
        <AuthTextField
          placeholder="Verification code"
          onTextChange={setCode}
          modifiers={[
            keyboardType('numeric'),
            autocorrectionDisabled(true),
            textContentType('oneTimeCode'),
            submitLabel('continue'),
            onSubmit(handleSubmit),
          ]}
        />
      </View>

      <AuthError message={error} />

      <PrimaryButton label="Continue" busyLabel="Verifying…" busy={busy} onPress={handleSubmit} />

      <AuthLink
        label={countdown > 0 ? `Resend code (${countdown})` : "Didn't get it? Resend"}
        onPress={countdown > 0 ? noop : onResend}
        muted
      />

      <AuthLink label="Use a different email" onPress={onBack} muted />
    </AuthForm>
  );
}

function noop() {}

const styles = StyleSheet.create({
  fields: { gap: 8 },
});
