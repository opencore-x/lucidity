import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { organizationsApi, type PublicJoinPreview } from '@/api/organizations';
import { invalidateTasks } from '@/hooks/taskCache';
import type {
  CreateOrganization,
  UpdateOrganization,
  InviteOrganizationMember,
  OrgRole,
  CreateInvitation,
  OrganizationPreview,
} from '@lucidity/shared';

/**
 * Organization data for the client.
 *
 * Note there is deliberately no "active organization" here. Lucidity is
 * GitHub-shaped rather than Slack-shaped: an org is a namespace a project lives
 * in, not a mode the app is in, so Today stays cross-org and nothing
 * here holds a current-workspace value. If a scope filter lands later it belongs
 * in view state, not in this layer.
 */

const orgsKey = ['organizations'] as const;
const orgKey = (id: string) => ['organizations', id] as const;
const membersKey = (id: string) => ['organizations', id, 'members'] as const;
const requestsKey = (id: string) => ['organizations', id, 'requests'] as const;
const domainsKey = (id: string) => ['organizations', id, 'domains'] as const;
const invitationsKey = (id: string) => ['organizations', id, 'invitations'] as const;

/** The orgs you belong to. Empty for almost everyone, which is the point — the
 *  UI must render exactly as it does today when this is `[]`. */
export function useOrganizations() {
  return useQuery({ queryKey: orgsKey, queryFn: organizationsApi.list });
}

export function useOrganization(id: string | undefined) {
  return useQuery({
    queryKey: orgKey(id ?? ''),
    queryFn: () => organizationsApi.get(id!),
    enabled: !!id,
  });
}

/** The public org page. Keyed on handle, since that's what the route carries. */
export function useOrganizationProfile(handle: string | undefined) {
  return useQuery({
    queryKey: ['organizations', 'profile', handle ?? ''],
    queryFn: () => organizationsApi.profile(handle!),
    enabled: !!handle,
    retry: false,
  });
}

/** Which orgs someone belongs to — the chips on their profile. */
export function useUserOrganizations(userHandle: string | undefined) {
  return useQuery({
    queryKey: ['organizations', 'forUser', userHandle ?? ''],
    queryFn: () => organizationsApi.forUser(userHandle!),
    enabled: !!userHandle,
  });
}

export function useCreateOrganization() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateOrganization) => organizationsApi.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: orgsKey });
      // A new org changes which projects you can see.
      queryClient.invalidateQueries({ queryKey: ['projects'] });
    },
  });
}

/** Orgs your email domain can join. Drives the post-signup screen. */
export function useDiscoverableOrganizations() {
  return useQuery({
    queryKey: ['organizations', 'discover'],
    queryFn: organizationsApi.discover,
  });
}

/**
 * What a join link leads to. Signed out it can only name the organization; signed
 * in it also says whether you're already in it or waiting on an admin.
 */
export function useJoinPreview(token: string | undefined, signedIn: boolean) {
  return useQuery({
    queryKey: ['organizations', 'join', token ?? '', signedIn],
    queryFn: (): Promise<PublicJoinPreview | OrganizationPreview> =>
      signedIn
        ? organizationsApi.previewJoin(token!)
        : organizationsApi.previewPublicJoin(token!),
    enabled: !!token,
    retry: false,
  });
}

/** Joining changes project visibility everywhere, so this invalidates broadly. */
function useJoinInvalidation() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: orgsKey });
    queryClient.invalidateQueries({ queryKey: ['projects'] });
    void invalidateTasks(queryClient);
  };
}

/**
 * The emailed invitation, read without an account.
 *
 * `retry: false` because the only failure that matters here is 404 — an unknown,
 * revoked or already-consumed token — and retrying it three times just makes the
 * "this link has expired" screen take two seconds longer to say so.
 */
export function useInvitationPreview(token: string | undefined) {
  return useQuery({
    queryKey: ['invitations', token ?? ''],
    queryFn: () => organizationsApi.previewInvitation(token!),
    enabled: !!token,
    retry: false,
  });
}

export function useAcceptInvitation() {
  const invalidate = useJoinInvalidation();
  return useMutation({
    mutationFn: (token: string) => organizationsApi.acceptInvitation(token),
    onSuccess: invalidate,
  });
}

/** Outstanding invitations for an org's admin screen. */
export function useInvitations(id: string | undefined) {
  return useQuery({
    queryKey: invitationsKey(id ?? ''),
    queryFn: () => organizationsApi.invitations(id!),
    enabled: !!id,
  });
}

export function useSendInvitation(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: CreateInvitation) => organizationsApi.sendInvitation(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: invitationsKey(id) }),
  });
}

export function useRevokeInvitation(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (invitationId: string) => organizationsApi.revokeInvitation(invitationId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: invitationsKey(id) }),
  });
}

export function useJoinByLink() {
  const invalidate = useJoinInvalidation();
  return useMutation({
    mutationFn: (token: string) => organizationsApi.join(token),
    onSuccess: invalidate,
  });
}

export function useRequestToJoin() {
  const invalidate = useJoinInvalidation();
  return useMutation({
    mutationFn: (id: string) => organizationsApi.requestToJoin(id),
    onSuccess: invalidate,
  });
}

export function useOrganizationMembers(id: string | undefined) {
  return useQuery({
    queryKey: membersKey(id ?? ''),
    queryFn: () => organizationsApi.members(id!),
    enabled: !!id,
  });
}

export function useInviteToOrganization(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: InviteOrganizationMember) => organizationsApi.invite(id, data),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: membersKey(id) }),
  });
}

export function useSetOrganizationRole(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: OrgRole }) =>
      organizationsApi.setRole(id, userId, role),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: membersKey(id) }),
  });
}

export function useRemoveOrganizationMember(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => organizationsApi.removeMember(id, userId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: membersKey(id) }),
  });
}

/** How much work is about to move, for the suspend dialog. */
export function useMemberWorkload(id: string, userId: string | undefined) {
  return useQuery({
    queryKey: ['organizations', id, 'workload', userId ?? ''],
    queryFn: () => organizationsApi.workload(id, userId!),
    enabled: !!userId,
  });
}

export function useSuspendMember(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, reassignTo }: { userId: string; reassignTo: string | null }) =>
      organizationsApi.suspend(id, userId, reassignTo),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: membersKey(id) });
      // Reassignment moves tasks, so the boards are stale too.
      void invalidateTasks(queryClient);
    },
  });
}

/**
 * Leave an organization.
 *
 * The server refuses if you're its last owner, since an org with nobody able to
 * administer it is unrecoverable. Invalidates broadly because leaving changes
 * which projects and tasks you can see, not just which orgs you're in.
 */
export function useLeaveOrganization() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => organizationsApi.leave(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: orgsKey });
      queryClient.invalidateQueries({ queryKey: ['organizations', 'profile'] });
      queryClient.invalidateQueries({ queryKey: ['projects'] });
      void invalidateTasks(queryClient);
    },
  });
}

export function useMembershipRequests(id: string | undefined) {
  return useQuery({
    queryKey: requestsKey(id ?? ''),
    queryFn: () => organizationsApi.requests(id!),
    enabled: !!id,
  });
}

export function useDecideMembershipRequest(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, approve }: { userId: string; approve: boolean }) =>
      approve
        ? organizationsApi.approveRequest(id, userId)
        : organizationsApi.declineRequest(id, userId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: requestsKey(id) });
      queryClient.invalidateQueries({ queryKey: membersKey(id) });
    },
  });
}

export function useOrganizationDomains(id: string | undefined) {
  return useQuery({
    queryKey: domainsKey(id ?? ''),
    queryFn: () => organizationsApi.domains(id!),
    enabled: !!id,
  });
}

/** Name, handle, description, avatar. */
export function useUpdateOrganization(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: UpdateOrganization) => organizationsApi.update(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['organizations'] });
      // The handle is the profile's cache key, so a rename has to clear it.
      queryClient.invalidateQueries({ queryKey: ['organizations', 'profile'] });
    },
  });
}

export function useResetInviteLink(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => organizationsApi.resetInviteLink(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: orgKey(id) }),
  });
}
