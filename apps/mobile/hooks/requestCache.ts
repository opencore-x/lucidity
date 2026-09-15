import type { QueryClient } from '@tanstack/react-query';
import type { RequestWithTask } from '@lucidity/shared';

export const requestListKey = (organizationId: string) => ['requests', organizationId] as const;

/** Show the saved assignee immediately, including the avatar and Unassigned filter. */
export function cacheUpdatedRequest(queryClient: QueryClient, updated: RequestWithTask) {
  queryClient.setQueryData<RequestWithTask[]>(requestListKey(updated.organizationId), (current) =>
    current?.map((request) => (request.id === updated.id ? updated : request))
  );
}
