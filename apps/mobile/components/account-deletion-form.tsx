import * as React from 'react';
import {
  Host,
  FieldGroup,
  Text,
  TextInput,
  Button,
  useNativeState,
} from '@expo/ui';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useNativeTextChange } from '@/hooks/useNativeTextChange';
import { matchesDeletionConfirmation } from '@/lib/auth/account-deletion';
import type { VerificationStep } from '@/lib/auth/account-reverification';

export type AccountDeletionFormProps = {
  email: string;
  busy: boolean;
  error?: string;
  step: VerificationStep | null;
  needsSignIn?: boolean;
  onDelete(confirmation: string): void;
  onVerify(value: string): void;
  onRestartVerification(): void;
  onSignInAgain(): void;
  onCancel(): void;
};

export function AccountDeletionForm(props: AccountDeletionFormProps) {
  const { colorScheme } = useColorScheme();
  // SDK 57's universal declarations omit the native listener/getter shared by iOS and Android.
  const confirmation = useNativeState('') as ReturnType<
    typeof import('@expo/ui/swift-ui').useNativeState<string>
  >;
  const [typed, setTyped] = React.useState('');
  useNativeTextChange(confirmation, setTyped);
  const canDelete =
    matchesDeletionConfirmation(props.email, typed) &&
    !props.busy &&
    !props.step &&
    !props.needsSignIn;
  const textStyle = { fontFamily: 'DMSans-Regular', fontSize: 16 };
  return (
    <Host style={{ flex: 1 }} colorScheme={colorScheme}>
      <FieldGroup>
        <FieldGroup.Section title="This is permanent">
          <Text textStyle={textStyle}>
            Your account, personal projects and tasks, hosted journal, messages,
            habits and saved preferences will be deleted. You will be signed out
            and your connected computers and API keys will lose access.
          </Text>
          <Text textStyle={textStyle}>
            Work in other people’s projects and organizations stays with
            anonymous attribution. Notes and Journal files in your personal
            vault stay on your devices or iCloud. Copies on connected computers
            are not erased remotely.
          </Text>
        </FieldGroup.Section>
        <FieldGroup.Section title="Confirm your account">
          <Text
            textStyle={textStyle}
          >{`Type ${props.email} exactly to continue.`}</Text>
          <TextInput
            value={confirmation}
            onChangeText={setTyped}
            placeholder="Account email"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            keyboardType="email-address"
            editable={!props.busy}
            testID="account-deletion-confirmation"
          />
        </FieldGroup.Section>
        {props.step && (
          <VerificationField
            key={props.step.strategy}
            step={props.step}
            busy={props.busy}
            onVerify={props.onVerify}
            onRestart={props.onRestartVerification}
          />
        )}
        {props.error && (
          <FieldGroup.Section>
            <Text
              textStyle={{
                ...textStyle,
                color: colorScheme === 'dark' ? '#FF453A' : '#C62828',
              }}
              testID="account-deletion-error"
            >
              {props.error}
            </Text>
          </FieldGroup.Section>
        )}
        {props.needsSignIn && (
          <FieldGroup.Section>
            <Button
              label="Sign in again"
              onPress={props.onSignInAgain}
              disabled={props.busy}
            />
          </FieldGroup.Section>
        )}
        <FieldGroup.Section>
          <Button
            variant="text"
            disabled={!canDelete}
            testID="account-deletion-submit"
            onPress={() => {
              const current = confirmation.get();
              if (
                canDelete &&
                matchesDeletionConfirmation(props.email, current)
              )
                props.onDelete(current);
            }}
          >
            <Text
              textStyle={{
                color: canDelete
                  ? colorScheme === 'dark'
                    ? '#FF453A'
                    : '#C62828'
                  : '#8E8E93',
                fontWeight: '600',
                textAlign: 'center',
              }}
              style={{ paddingVertical: 8 }}
            >
              {props.busy ? 'Please wait…' : 'Permanently delete account'}
            </Text>
          </Button>
          <Button
            variant="text"
            label="Keep my account"
            disabled={props.busy}
            onPress={props.onCancel}
          />
        </FieldGroup.Section>
      </FieldGroup>
    </Host>
  );
}

function VerificationField({
  step,
  busy,
  onVerify,
  onRestart,
}: {
  step: VerificationStep;
  busy: boolean;
  onVerify(value: string): void;
  onRestart(): void;
}) {
  const value = useNativeState('') as ReturnType<
    typeof import('@expo/ui/swift-ui').useNativeState<string>
  >;
  const [text, setText] = React.useState('');
  useNativeTextChange(value, setText);
  return (
    <FieldGroup.Section title="Verify it is you">
      <Text>{step.label}</Text>
      <TextInput
        value={value}
        onChangeText={setText}
        placeholder={
          step.strategy === 'password' ? 'Password' : 'Verification code'
        }
        secureTextEntry={step.strategy === 'password'}
        autoCapitalize="none"
        autoCorrect={false}
        editable={!busy}
      />
      <Button
        label="Verify sign-in"
        disabled={busy || !text}
        onPress={() => onVerify(value.get())}
      />
      <Button
        label="Start verification again"
        variant="text"
        disabled={busy}
        onPress={onRestart}
      />
    </FieldGroup.Section>
  );
}
