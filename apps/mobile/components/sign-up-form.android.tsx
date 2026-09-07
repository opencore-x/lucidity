import { AuthForm, AuthTextField, PrimaryButton, AuthError } from '@/components/native/AuthForm';
import { useSignUp } from '@clerk/clerk-expo';
import * as React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  keyboardType,
  textInputAutocapitalization,
  autocorrectionDisabled,
  textContentType,
  submitLabel,
  onSubmit,
} from '@/lib/ui/modifiers';
import { FONTS } from '@/lib/fonts';
import { AUTH_COLORS, AUTH_RIPPLE } from '@/components/native/authTokens';
import { useAuthSheetStore } from '@/stores/authSheetStore';

/** Android twin of the sign-up step. Clerk logic and modifier arrays are the iOS file's; only
 *  the stacks are React Native. */
export function SignUpForm() {
  const { signUp, isLoaded } = useSignUp();
  // Prefilled when we already know the address — arriving from an invitation, say.
  const initialEmail = useAuthSheetStore((s) => s.email);
  const setStoreEmail = useAuthSheetStore((s) => s.setEmail);
  const go = useAuthSheetStore((s) => s.go);

  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState(initialEmail);
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const handleSubmit = React.useCallback(async () => {
    if (!isLoaded || busy) return;
    setBusy(true);
    const parts = name.trim().split(/\s+/);
    const firstName = parts[0] || '';
    const lastName = parts.slice(1).join(' ') || undefined;
    try {
      await signUp.create({ emailAddress: email, password, firstName, lastName });
      await signUp.prepareEmailAddressVerification({ strategy: 'email_code' });
      setStoreEmail(email);
      go('verify-email');
    } catch (err) {
      // See https://go.clerk.com/mRUDrIe for more info on error handling
      if (err instanceof Error) setError(err.message);
      else console.error(JSON.stringify(err, null, 2));
    } finally {
      setBusy(false);
    }
  }, [isLoaded, busy, signUp, email, password, name, setStoreEmail, go]);

  const onSignIn = React.useCallback(() => {
    setStoreEmail(email);
    go('sign-in');
  }, [email, setStoreEmail, go]);

  return (
    <AuthForm title="Create your account" subtitle="A few details and you're in.">
      <View style={styles.fields}>
        <AuthTextField
          placeholder="Full name"
          onTextChange={setName}
          modifiers={[textInputAutocapitalization('words'), textContentType('name')]}
        />
        <AuthTextField
          placeholder="Email"
          initialText={initialEmail}
          onTextChange={setEmail}
          modifiers={[
            keyboardType('email-address'),
            textInputAutocapitalization('never'),
            autocorrectionDisabled(true),
            textContentType('emailAddress'),
          ]}
        />
        <AuthTextField
          placeholder="Password"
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
        label="Continue"
        busyLabel="Creating account…"
        busy={busy}
        onPress={handleSubmit}
      />

      <View style={styles.footer}>
        <Text style={styles.footerText}>Already have an account?</Text>
        <Pressable
          onPress={onSignIn}
          accessibilityRole="button"
          android_ripple={{ color: AUTH_RIPPLE.onDark }}
          style={styles.footerButton}>
          <Text style={styles.footerAction}>Sign in</Text>
        </Pressable>
      </View>
    </AuthForm>
  );
}

const styles = StyleSheet.create({
  fields: { gap: 8 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  footerText: { color: AUTH_COLORS.muted, fontFamily: FONTS.regular, fontSize: 13 },
  footerButton: { paddingHorizontal: 8, paddingVertical: 10, borderRadius: 8, overflow: 'hidden' },
  footerAction: { color: AUTH_COLORS.accent, fontFamily: FONTS.semibold, fontSize: 13 },
});
