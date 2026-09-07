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
  autocorrectionDisabled,
  textContentType,
  submitLabel,
  onSubmit,
} from '@/lib/ui/modifiers';
import { useAuthSheetStore } from '@/stores/authSheetStore';
import { signInFollowUp } from '@/lib/auth/signInOutcome';

/** Android twin of the reset-password step. Clerk logic and modifier arrays are the iOS
 *  file's; only the stacks are React Native. */
export function ResetPasswordForm() {
  const { signIn, setActive, isLoaded } = useSignIn();
  const email = useAuthSheetStore((s) => s.email);
  const go = useAuthSheetStore((s) => s.go);

  const [password, setPassword] = React.useState('');
  const [code, setCode] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const handleSubmit = React.useCallback(async () => {
    if (!isLoaded || busy) return;
    setBusy(true);
    try {
      const result = await signIn.attemptFirstFactor({
        strategy: 'reset_password_email_code',
        code,
        password,
      });
      if (result.status === 'complete') {
        await setActive({ session: result.createdSessionId });
        return;
      }
      // Same hole the sign-in form had, on the path people reach when they have forgotten the
      // password: an instance that asks for a second factor answers the reset with
      // `needs_second_factor`, and this was a console line and a screen that did nothing.
      const follow = signInFollowUp(result);
      if (follow.kind === 'second-factor') {
        setError(null);
        go('second-factor');
        return;
      }
      setError(follow.message);
    } catch (err) {
      // See https://go.clerk.com/mRUDrIe for more info on error handling
      if (err instanceof Error) setError(err.message);
      else console.error(JSON.stringify(err, null, 2));
    } finally {
      setBusy(false);
    }
  }, [isLoaded, busy, signIn, setActive, code, password, go]);

  const onBack = React.useCallback(() => go('forgot-password'), [go]);

  return (
    <AuthForm
      title="Set a new password"
      subtitle={`Enter the code sent to ${email || 'your email'} and pick a new password.`}>
      <View style={styles.fields}>
        <AuthTextField
          placeholder="Verification code"
          onTextChange={setCode}
          modifiers={[
            keyboardType('numeric'),
            autocorrectionDisabled(true),
            textContentType('oneTimeCode'),
          ]}
        />
        <AuthTextField
          placeholder="New password"
          secure
          onTextChange={setPassword}
          modifiers={[
            textContentType('newPassword'),
            submitLabel('continue'),
            onSubmit(handleSubmit),
          ]}
        />
      </View>

      <AuthError message={error} />

      <PrimaryButton
        label="Reset password"
        busyLabel="Resetting…"
        busy={busy}
        onPress={handleSubmit}
      />

      <AuthLink label="Send a new code" onPress={onBack} muted />
    </AuthForm>
  );
}

const styles = StyleSheet.create({
  fields: { gap: 8 },
});
