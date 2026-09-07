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

/** Android twin of the forgot-password step. Clerk logic and modifier arrays are the iOS
 *  file's; only the stacks are React Native. */
export function ForgotPasswordForm() {
  const { signIn, isLoaded } = useSignIn();
  // Carried over from sign-in, so the address usually isn't retyped.
  const initialEmail = useAuthSheetStore((s) => s.email);
  const setStoreEmail = useAuthSheetStore((s) => s.setEmail);
  const go = useAuthSheetStore((s) => s.go);

  const [email, setEmail] = React.useState(initialEmail);
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const handleSubmit = React.useCallback(async () => {
    const address = email.trim();
    if (!address) {
      setError('Email is required');
      return;
    }
    if (!isLoaded || busy) return;
    setBusy(true);
    try {
      await signIn.create({ strategy: 'reset_password_email_code', identifier: address });
      setStoreEmail(address);
      go('reset-password');
    } catch (err) {
      // See https://go.clerk.com/mRUDrIe for more info on error handling
      if (err instanceof Error) setError(err.message);
      else console.error(JSON.stringify(err, null, 2));
    } finally {
      setBusy(false);
    }
  }, [email, isLoaded, busy, signIn, setStoreEmail, go]);

  const onBack = React.useCallback(() => go('sign-in'), [go]);

  return (
    <AuthForm title="Forgot password?" subtitle="We'll email you a code to reset it.">
      <View style={styles.fields}>
        <AuthTextField
          placeholder="Email"
          initialText={initialEmail}
          onTextChange={setEmail}
          modifiers={[
            keyboardType('email-address'),
            textInputAutocapitalization('never'),
            autocorrectionDisabled(true),
            textContentType('emailAddress'),
            submitLabel('continue'),
            onSubmit(handleSubmit),
          ]}
        />
      </View>

      <AuthError message={error} />

      <PrimaryButton
        label="Send the code"
        busyLabel="Sending…"
        busy={busy}
        onPress={handleSubmit}
      />

      <AuthLink label="Back to sign in" onPress={onBack} muted />
    </AuthForm>
  );
}

const styles = StyleSheet.create({
  fields: { gap: 8 },
});
