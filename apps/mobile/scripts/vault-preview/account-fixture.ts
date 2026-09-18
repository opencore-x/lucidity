// Used only by the isolated preview Metro config, only for UserMenu's account
// hooks. Render the real shared menu without an account, requests or sign-out.
export const useUser = () => ({
  user: { fullName: 'Notes Preview', emailAddresses: [], imageUrl: undefined },
});
export const useAuth = () => ({ signOut: async () => {} });
export const useMe = () => ({ data: { handle: 'notes-preview' } });
export const useUnreadCount = () => ({ data: 0 });
export const useRouter = () => ({ push: () => {} });
