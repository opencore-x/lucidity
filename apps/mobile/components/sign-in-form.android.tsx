import {
  AuthForm,
  AuthTextField,
  PrimaryButton,
  AuthLink,
  AuthError,
} from '@/components/native/AuthForm';
import { useSignIn } from '@clerk/clerk-expo';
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
import { signInFollowUp } from '@/lib/auth/signInOutcome';

/**
 * Android twin of the sign-in step.
 *
 * The Clerk half is copied across verbatim, including the modifier arrays: they are behaviour
 * (which keyboard, what the return key does, what the password manager is allowed to fill), and
 * `AuthTextField`'s twin reads exactly the same descriptors the SwiftUI field does. Only the
 * layout changes — plain views for the stacks, since `@expo/ui`'s are SwiftUI.
 *
 * This instance requires a second factor for password sign-in, which used to mean the password
 * path could not complete at all. It can now: a `needs_second_factor` status hands off to
 * `second-factor-form`. `lib/auth/devTicketSignIn.ts` is still how an emulator signs in, for its
 * own reason (adb cannot drive a form sitting behind the soft keyboard), not for want of a step.
 */
export function SignInForm() {
  const { signIn, setActive, isLoaded } = useSignIn();
  // Prefilled when we already know the address — arriving from an invitation, say.
  const initialEmail = useAuthSheetStore((s) => s.email);
  const setStoreEmail = useAuthSheetStore((s) => s.setEmail);
  const go = useAuthSheetStore((s) => s.go);

  const [email, setEmail] = React.useState(initialEmail);
  const [password, setPassword] = React.useState('');
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const handleSubmit = React.useCallback(async () => {
    if (!isLoaded || busy) return;
    setBusy(true);
    try {
      const attempt = await signIn.create({ identifier: email, password });
      if (attempt.status === 'complete') {
        setError(null);
        // No navigation on the other side of this: Clerk flips `isSignedIn`, the root
        // layout rebuilds, and this screen stops being a route at all.
        await setActive({ session: attempt.createdSessionId });
        return;
      }
      // Anything else used to be a `console.error` and nothing on screen, which is why email
      // sign-in appeared to do nothing at all on an instance that asks for a second factor.
      // `signInFollowUp` reads the status Clerk actually returned: a factor we can collect a
      // code for becomes the next step, and everything else becomes a sentence.
      const follow = signInFollowUp(attempt);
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
  }, [isLoaded, busy, signIn, setActive, email, password, go]);

  const onForgot = React.useCallback(() => {
    // Hand over whatever was typed so the next step isn't asking for it again.
    setStoreEmail(email);
    go('forgot-password');
  }, [email, setStoreEmail, go]);

  const onSignUp = React.useCallback(() => {
    setStoreEmail(email);
    go('sign-up');
  }, [email, setStoreEmail, go]);

  return (
    <AuthForm title="Welcome back" subtitle="Sign in to pick up where you left off.">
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
          ]}
        />
        <AuthTextField
          placeholder="Password"
          secure
          onTextChange={setPassword}
          modifiers={[textContentType('password'), submitLabel('continue'), onSubmit(handleSubmit)]}
        />
      </View>

      <AuthError message={error} />

      <PrimaryButton label="Continue" busyLabel="Signing in…" busy={busy} onPress={handleSubmit} />

      <AuthLink label="Forgot your password?" onPress={onForgot} />

      <View style={styles.footer}>
        <Text style={styles.footerText}>Don&apos;t have an account?</Text>
        <Pressable
          onPress={onSignUp}
          accessibilityRole="button"
          android_ripple={{ color: AUTH_RIPPLE.onDark }}
          style={styles.footerButton}>
          <Text style={styles.footerAction}>Sign up</Text>
        </Pressable>
      </View>
    </AuthForm>
  );
}

const styles = StyleSheet.create({
  fields: { gap: 8 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 },
  footerText: { color: AUTH_COLORS.muted, fontFamily: FONTS.regular, fontSize: 13 },
  // Padded out to something you can actually hit: the word on its own is a ~50pt target in a
  // row that looks like one continuous sentence.
  footerButton: { paddingHorizontal: 8, paddingVertical: 10, borderRadius: 8, overflow: 'hidden' },
  footerAction: { color: AUTH_COLORS.accent, fontFamily: FONTS.semibold, fontSize: 13 },
});
