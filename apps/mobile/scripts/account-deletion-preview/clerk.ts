export let verified = false;
export const useAuth = () => ({
  userId: 'user_preview',
  signOut: async () => {},
});
const session = {
  startVerification: async () => ({
    status: 'needs_first_factor',
    supportedFirstFactors: [
      {
        strategy: 'email_code',
        emailAddressId: 'email_preview',
        safeIdentifier: 'alex@example.test',
      },
    ],
  }),
  prepareFirstFactorVerification: async () => ({}),
  attemptFirstFactorVerification: async ({ code }: { code: string }) => {
    if (code !== '123456') throw new Error('Wrong code');
    verified = true;
    return { status: 'complete' };
  },
  getToken: async () => 'synthetic-token',
};
export const useSession = () => ({ session });
