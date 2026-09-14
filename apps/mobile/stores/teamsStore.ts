import { create } from 'zustand';

/** The organization shown in Teams. This does not change the scope of other screens. */
export const useTeamsStore = create<{
  organizationId: string | null;
  selectOrganization: (id: string) => void;
}>((set) => ({
  organizationId: null,
  selectOrganization: (organizationId) => set({ organizationId }),
}));
