export const useUser = () => ({ user: { fullName: 'Alex Morgan' } });
// Disable account-scoped background queries in this isolated fixture.
export const useAuth = () => ({ userId: null });
