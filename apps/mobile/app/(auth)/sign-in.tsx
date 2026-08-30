import { useLocalSearchParams } from 'expo-router';
import * as React from 'react';
import { AuthLanding } from '@/components/native/AuthLanding';
import { useAuthSheetStore, type AuthStep } from '@/stores/authSheetStore';

/**
 * The only signed-out route. Sign-up, verify, forgot and reset used to be four more;
 * they are steps of the one bottom sheet now (`AuthSheet`), so the artwork behind them
 * stays put instead of being replaced by each form in turn.
 *
 * `step` and `email` arrive from the invitation screen, which knows both which form
 * the person needs and the address it was sent to.
 */
export default function SignInScreen() {
  const { step, email } = useLocalSearchParams<{ step?: string; email?: string }>();
  const setEmail = useAuthSheetStore((s) => s.setEmail);

  React.useEffect(() => {
    if (email) setEmail(email);
  }, [email, setEmail]);

  const initialStep: AuthStep | undefined = step === 'sign-up' || step === 'sign-in' ? step : undefined;

  return <AuthLanding initialStep={initialStep} />;
}
