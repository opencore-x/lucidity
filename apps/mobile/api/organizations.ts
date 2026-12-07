import { apiClient } from './client';
import type {
  Organization,
  CreateOrganization,
  UpdateOrganization,
  OrganizationMemberWithUser,
  InviteOrganizationMember,
  OrganizationDomain,
  CreateOrganizationDomain,
  MembershipRequestWithUser,
  OrganizationPreview,
  OrganizationProfile,
  UserOrganization,
  OrgRole,
  CreateInvitation,
  Invitation,
  InvitationPreview,
} from '@lucidity/shared';

/** What a join link says to someone who hasn't signed in. */
export type PublicJoinPreview = Pick<OrganizationPreview, 'name' | 'handle' | 'avatarUrl'> & {
  joinMode: 'auto_join' | 'request';
};

type JoinResult = {
  status: 'joined' | 'requested' | 'already_member';
  organizationId?: string;
  name?: string;
};

export const organizationsApi = {
  list: () => apiClient<Organization[]>('/api/organizations'),

  get: (id: string) => apiClient<Organization>(`/api/organizations/${id}`),

  /** The public profile, by handle — what /org/<handle> renders. */
  profile: (handle: string) =>
    apiClient<OrganizationProfile>(`/api/organizations/by-handle/${handle}`),

  /** Which orgs a person belongs to, for their profile. */
  forUser: (userHandle: string) =>
    apiClient<UserOrganization[]>(`/api/users/by-handle/${userHandle}/organizations`),

  create: (data: CreateOrganization) =>
    apiClient<Organization>('/api/organizations', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  update: (id: string, data: UpdateOrganization) =>
    apiClient<Organization>(`/api/organizations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  /**
   * Orgs whose verified email domain matches yours. This is the signup screen —
   * sign up with a work address and the place you belong is already listed.
   * Returns [] for anyone on a personal address, who joins by link instead.
   */
  discover: () => apiClient<OrganizationPreview[]>('/api/organizations/discover'),

  previewJoin: (token: string) =>
    apiClient<OrganizationPreview>(`/api/organizations/join/${token}`),

  previewPublicJoin: (token: string) =>
    apiClient<PublicJoinPreview>(`/api/public/join/${token}`),

  join: (token: string) =>
    apiClient<JoinResult>(`/api/organizations/join/${token}`, { method: 'POST' }),

  /**
   * What an emailed invitation leads to. Unauthenticated — the recipient is by
   * definition someone who might not have an account, which is the whole reason
   * invitations exist separately from the reusable join link above.
   */
  previewInvitation: (token: string) =>
    apiClient<InvitationPreview>(`/api/public/invitations/${token}`),

  acceptInvitation: (token: string) =>
    apiClient<{ organization: Organization; role: OrgRole }>(
      `/api/organizations/invitations/${token}/accept`,
      { method: 'POST' },
    ),

  invitations: (id: string) => apiClient<Invitation[]>(`/api/organizations/${id}/invitations`),

  sendInvitation: (id: string, data: CreateInvitation) =>
    apiClient<Invitation & { emailSent: boolean; emailError?: string }>(
      `/api/organizations/${id}/invitations`,
      { method: 'POST', body: JSON.stringify(data) },
    ),

  revokeInvitation: (invitationId: string) =>
    apiClient<void>(`/api/organizations/invitations/${invitationId}`, { method: 'DELETE' }),

  requestToJoin: (id: string) =>
    apiClient<JoinResult>(`/api/organizations/${id}/request`, { method: 'POST' }),

  members: (id: string) =>
    apiClient<OrganizationMemberWithUser[]>(`/api/organizations/${id}/members`),

  invite: (id: string, data: InviteOrganizationMember) =>
    apiClient<OrganizationMemberWithUser>(`/api/organizations/${id}/members`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  setRole: (id: string, userId: string, role: OrgRole) =>
    apiClient<unknown>(`/api/organizations/${id}/members/${userId}`, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),

  removeMember: (id: string, userId: string) =>
    apiClient<void>(`/api/organizations/${id}/members/${userId}`, { method: 'DELETE' }),

  leave: (id: string) =>
    apiClient<void>(`/api/organizations/${id}/leave`, { method: 'POST' }),

  /** What the suspend dialog needs before it can offer to hand the work over. */
  workload: (id: string, userId: string) =>
    apiClient<{ openTasks: number; tasks: { id: string; title: string }[] }>(
      `/api/organizations/${id}/members/${userId}/workload`,
    ),

  suspend: (id: string, userId: string, reassignTo: string | null) =>
    apiClient<unknown>(`/api/organizations/${id}/members/${userId}/suspend`, {
      method: 'POST',
      body: JSON.stringify({ reassignTo }),
    }),

  unsuspend: (id: string, userId: string) =>
    apiClient<unknown>(`/api/organizations/${id}/members/${userId}/unsuspend`, {
      method: 'POST',
    }),

  requests: (id: string) =>
    apiClient<MembershipRequestWithUser[]>(`/api/organizations/${id}/requests`),

  approveRequest: (id: string, userId: string) =>
    apiClient<unknown>(`/api/organizations/${id}/requests/${userId}/approve`, {
      method: 'POST',
    }),

  declineRequest: (id: string, userId: string) =>
    apiClient<void>(`/api/organizations/${id}/requests/${userId}`, { method: 'DELETE' }),

  domains: (id: string) =>
    apiClient<OrganizationDomain[]>(`/api/organizations/${id}/domains`),

  addDomain: (id: string, data: CreateOrganizationDomain) =>
    apiClient<OrganizationDomain>(`/api/organizations/${id}/domains`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  removeDomain: (id: string, domainId: string) =>
    apiClient<void>(`/api/organizations/${id}/domains/${domainId}`, { method: 'DELETE' }),

  /** Rotation is revocation — there is no separate revoke. */
  resetInviteLink: (id: string) =>
    apiClient<{ inviteToken: string }>(`/api/organizations/${id}/invite-link/reset`, {
      method: 'POST',
    }),

  settings: (id: string) =>
    apiClient<Record<string, string>>(`/api/organizations/${id}/settings`),

  updateSettings: (id: string, data: Record<string, string>) =>
    apiClient<Record<string, string>>(`/api/organizations/${id}/settings`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
};
