export const useAuth = () => ({
  userId: 'goals-preview-alice',
  isSignedIn: true,
  signOut: async () => {},
  getToken: async () => 'luc_harness_alice_000000',
});
export const useUser = () => ({
  user: {
    id: 'goals-preview-alice',
    firstName: 'Alex',
    fullName: 'Alex Preview',
    imageUrl: null,
    emailAddresses: [],
  },
});
