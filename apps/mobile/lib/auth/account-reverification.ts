import type { useSession } from '@clerk/clerk-expo';

type Session = NonNullable<ReturnType<typeof useSession>['session']>;
type Verification = Awaited<ReturnType<Session['startVerification']>>;
export type VerificationStep = {
  strategy: 'email_code' | 'phone_code' | 'password' | 'totp' | 'backup_code';
  second: boolean;
  label: string;
};

async function nextStep(
  session: Session,
  result: Verification,
): Promise<VerificationStep | null> {
  if (result.status === 'complete') {
    await session.getToken({ skipCache: true });
    return null;
  }
  const second = result.status === 'needs_second_factor';
  const factors = second
    ? result.supportedSecondFactors
    : result.supportedFirstFactors;
  const preference = second
    ? ['totp', 'phone_code', 'backup_code']
    : ['email_code', 'password', 'phone_code'];
  for (const strategy of preference) {
    const factor = factors?.find((f) => f.strategy === strategy);
    if (!factor) continue;
    if (factor.strategy === 'email_code') {
      await session.prepareFirstFactorVerification({
        strategy: 'email_code',
        emailAddressId: factor.emailAddressId,
      });
      return {
        strategy: 'email_code',
        second: false,
        label: `Enter the code sent to ${factor.safeIdentifier}.`,
      };
    }
    if (factor.strategy === 'phone_code') {
      if (second)
        await session.prepareSecondFactorVerification({
          strategy: 'phone_code',
          phoneNumberId: factor.phoneNumberId,
        });
      else
        await session.prepareFirstFactorVerification({
          strategy: 'phone_code',
          phoneNumberId: factor.phoneNumberId,
        });
      return {
        strategy: 'phone_code',
        second,
        label: `Enter the code sent to ${factor.safeIdentifier}.`,
      };
    }
    if (factor.strategy === 'password')
      return {
        strategy: 'password',
        second: false,
        label: 'Enter your password to verify it is you.',
      };
    if (factor.strategy === 'totp')
      return {
        strategy: 'totp',
        second: true,
        label: 'Enter a code from your authenticator app.',
      };
    if (factor.strategy === 'backup_code')
      return {
        strategy: 'backup_code',
        second: true,
        label: 'Enter one of your recovery codes.',
      };
  }
  throw new Error('SIGN_IN_AGAIN');
}

export async function beginAccountVerification(session: Session) {
  return nextStep(
    session,
    await session.startVerification({ level: 'second_factor' }),
  );
}

export async function verifyAccountStep(
  session: Session,
  step: VerificationStep,
  value: string,
) {
  const result =
    step.strategy === 'password'
      ? await session.attemptFirstFactorVerification({
          strategy: 'password',
          password: value,
        })
      : step.second
        ? await session.attemptSecondFactorVerification({
            strategy: step.strategy as 'phone_code' | 'totp' | 'backup_code',
            code: value.trim(),
          })
        : await session.attemptFirstFactorVerification({
            strategy: step.strategy as 'email_code' | 'phone_code',
            code: value.trim(),
          });
  return nextStep(session, result);
}
