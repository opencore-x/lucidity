import { AuthForm, AuthTextField, PrimaryButton, AuthLink, AuthError } from '@/components/native/AuthForm';
import { useSignIn } from '@clerk/clerk-expo';
import * as React from 'react';
import { HStack, VStack, Spacer, Button, Text as UIText } from '@expo/ui/swift-ui';
import {
  keyboardType,
  textInputAutocapitalization,
  autocorrectionDisabled,
  textContentType,
  submitLabel,
  onSubmit,
  foregroundStyle,
  font,
  buttonStyle,
  frame,
} from '@/lib/ui/modifiers';
import { useAuthSheetStore } from '@/stores/authSheetStore';
import { signInFollowUp } from '@/lib/auth/signInOutcome';

const MUTED_GRAY = '#8E8E93';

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
      <VStack spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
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
      </VStack>

      <AuthError message={error} />

      <PrimaryButton
        label="Continue"
        busyLabel="Signing in…"
        busy={busy}
        onPress={handleSubmit}
      />

      <AuthLink label="Forgot your password?" onPress={onForgot} />

      <HStack spacing={4} modifiers={[frame({ maxWidth: Infinity })]}>
        <Spacer />
        <UIText modifiers={[foregroundStyle(MUTED_GRAY), font({ size: 13 })]}>
          Don&apos;t have an account?
        </UIText>
        <Button onPress={onSignUp} modifiers={[buttonStyle('borderless')]}>
          <UIText modifiers={[font({ size: 13, weight: 'semibold' })]}>Sign up</UIText>
        </Button>
        <Spacer />
      </HStack>
    </AuthForm>
  );
}
