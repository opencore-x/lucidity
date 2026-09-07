import * as React from 'react';
import { BottomSheet, Group, VStack } from '@expo/ui/swift-ui';
import { frame, padding, presentationDragIndicator } from '@/lib/ui/modifiers';
import { useAuthSheetStore } from '@/stores/authSheetStore';
import { SignInForm } from '@/components/sign-in-form';
import { SecondFactorForm } from '@/components/second-factor-form';
import { SignUpForm } from '@/components/sign-up-form';
import { VerifyEmailForm } from '@/components/verify-email-form';
import { ForgotPasswordForm } from '@/components/forgot-password-form';
import { ResetPasswordForm } from '@/components/reset-password-form';

/**
 * The signed-out forms, in one native bottom sheet over the landing hero.
 *
 * They were five routes: sign-in pushed forgot-password pushed reset-password, and
 * sign-up presented as a modal that pushed verify-email. Each one replaced the whole
 * screen, so the artwork behind them was only ever visible for the first frame. Here
 * the step swaps inside the sheet and the hero stays where it is.
 *
 * Renders no `Host` of its own — it is a SwiftUI subtree and belongs inside the
 * landing's, mounted from a zero-height anchor so the sheet's own view takes up no
 * room in the layout it is presented from.
 */
export function AuthSheet() {
  const step = useAuthSheetStore((s) => s.step);
  const close = useAuthSheetStore((s) => s.close);

  return (
    <BottomSheet
      isPresented={step !== null}
      onIsPresentedChange={(isOpen) => {
        // Only fires on a swipe-down dismiss; closing from JS doesn't re-enter here.
        if (!isOpen) close();
      }}
      // Each step is a different height, and a sheet that sizes to its contents is
      // what makes swapping them read as one sheet changing rather than several sheets.
      fitToContents>
      <Group
        modifiers={[
          frame({ maxWidth: Infinity }),
          padding({ top: 12, leading: 20, trailing: 20, bottom: 8 }),
          presentationDragIndicator('visible'),
        ]}>
        <VStack spacing={0} modifiers={[frame({ maxWidth: Infinity })]}>
          {step === 'sign-in' ? <SignInForm /> : null}
          {step === 'second-factor' ? <SecondFactorForm /> : null}
          {step === 'sign-up' ? <SignUpForm /> : null}
          {step === 'verify-email' ? <VerifyEmailForm /> : null}
          {step === 'forgot-password' ? <ForgotPasswordForm /> : null}
          {step === 'reset-password' ? <ResetPasswordForm /> : null}
        </VStack>
      </Group>
    </BottomSheet>
  );
}
