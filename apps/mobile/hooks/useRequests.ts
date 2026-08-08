import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { requestsApi } from '@/api/requests';
import type { CreateRequest, UpdateRequest } from '@lucidity/shared';

/**
 * Procurement requests for one organization.
 *
 * No optimistic row on create, unlike tasks. A request's whole point is its
 * identifier — PROC-142 is what someone writes on a whiteboard — and the server
 * allocates it. A temporary row showing a blank or guessed number would be
 * showing the one field that has to be right before it is.
 */
const listKey = (organizationId: string) => ['requests', organizationId] as const;

export function useRequests(organizationId: string | undefined) {
  return useQuery({
    queryKey: listKey(organizationId ?? ''),
    queryFn: () => requestsApi.list(organizationId!),
    enabled: !!organizationId,
  });
}

export function useCreateRequest(organizationId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateRequest) => requestsApi.create(data),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: listKey(organizationId ?? '') });
      // The ticket is a task, so every list that counts tasks just changed.
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });
}

export function useUpdateRequest(organizationId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateRequest }) =>
      requestsApi.update(id, data),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: listKey(organizationId ?? '') });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}

export function useDeleteRequest(organizationId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => requestsApi.delete(id),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: listKey(organizationId ?? '') });
      queryClient.invalidateQueries({ queryKey: ['tasks'] });
    },
  });
}
