import * as React from 'react';
import { create } from 'zustand';

export const projects = Array.from({ length: 12 }, (_, index) => ({
  id: `project-${index + 1}`,
  name: `Project ${index + 1}`,
  key: `P${index + 1}`,
  organizationId: 'preview-org',
  isArchived: false,
}));
export const usePreview = create<{ fail: boolean; writes: unknown[]; failure: () => void }>(
  (set) => ({
    fail: true,
    writes: [],
    failure: () => set({ fail: true }),
  }),
);
function useMutation(kind: string) {
  const [isPending, setPending] = React.useState(false);
  const mutateAsync = async (data: unknown) => {
    setPending(true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    setPending(false);
    if (usePreview.getState().fail) {
      usePreview.setState({ fail: false });
      throw new Error('Synthetic save failed. Please try again.');
    }
    usePreview.setState((state) => ({ writes: [...state.writes, { kind, data }] }));
    return data;
  };
  return { isPending, mutateAsync, mutate: (data: unknown) => void mutateAsync(data) };
}
export const useProjects = () => ({ data: projects, isPending: false, isError: false });
export const useOrganization = () => ({ data: { viewerRole: 'owner' } });
export const useCommandOrganization = () => {};
export const useStandups = () => ({
  data: [],
  isLoading: false,
  isError: false,
  refetch: async () => {},
});
export const useCreateStandup = () => useMutation('standup');
export const useRequests = () => ({ data: [] });
export const useCreateRequest = () => useMutation('create-request');
export const useUpdateRequest = () => useMutation('update-request');
export const useVoiceInput = () => ({
  open: false,
  recording: false,
  opening: false,
  stopping: false,
  toggle() {},
  openSession() {},
});
export const useLocalSearchParams = () => ({ orgId: 'preview-org' });
export const useRouter = () => ({ push() {} });
export const Stack = { Screen: () => null };
export function RequestAssigneeMenu() {
  return null;
}
export function openContentReport(type: string, id: string) {
  usePreview.setState((state) => ({ writes: [...state.writes, { type, id }] }));
}
