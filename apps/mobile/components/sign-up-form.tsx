import { AuthForm, AuthTextField, PrimaryButton, AuthError } from '@/components/native/AuthForm';
import { useSignUp } from '@clerk/clerk-expo';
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

const MUTED_GRAY = '#8E8E93';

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
      <VStack spacing={8} modifiers={[frame({ maxWidth: Infinity })]}>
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
      </VStack>

      <AuthError message={error} />

      <PrimaryButton
        label="Continue"
        busyLabel="Creating account…"
        busy={busy}
        onPress={handleSubmit}
      />

      <HStack spacing={4} modifiers={[frame({ maxWidth: Infinity })]}>
        <Spacer />
        <UIText modifiers={[foregroundStyle(MUTED_GRAY), font({ size: 13 })]}>
          Already have an account?
        </UIText>
        <Button onPress={onSignIn} modifiers={[buttonStyle('borderless')]}>
          <UIText modifiers={[font({ size: 13, weight: 'semibold' })]}>Sign in</UIText>
        </Button>
        <Spacer />
      </HStack>
    </AuthForm>
  );
}
