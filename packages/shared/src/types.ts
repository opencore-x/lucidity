import { z } from 'zod';

import {
  PROJECT_VISIBILITY_VALUES,
  MEMBER_ACCESS_VALUES,
  PROJECT_ACCESS_VALUES,
  ORG_ROLE_VALUES,
  ORG_ENROLLMENT_MODE_VALUES,
  SENDER_KINDS,
  CONNECTION_STATUS_VALUES,
  HARNESS_REQUEST_KINDS,
  APPROVAL_DECISIONS,
  WORKSPACE_MODES,
} from './constants.js';
import {
  TaskSchema,
  CreateTaskSchema,
  UpdateTaskSchema,
} from './schemas/task.js';
import { NotificationSchema } from './schemas/notification.js';
import {
  CreateInvitationSchema,
  InvitationSchema,
  InvitationPreviewSchema,
} from './schemas/organization.js';
import {
  RequestSchema,
  CreateRequestSchema,
  UpdateRequestSchema,
  RequestWithTaskSchema,
} from './schemas/request.js';
import {
  UserSchema,
  CreateUserSchema,
  UpdateUserSchema,
  UpdateProfileSchema,
  PublicUserSchema,
  PublicProfileSchema,
  ClaimHandleSchema,
} from './schemas/user.js';

import {
  ConnectionSchema,
  CreateConnectionSchema,
  ConnectionWithUserSchema,
} from './schemas/connection.js';

import {
  ConversationSchema,
  CreateConversationSchema,
  ConversationSummarySchema,
  MessageSchema,
  CreateMessageSchema,
  MessageWithAuthorSchema,
} from './schemas/conversation.js';
import {
  JournalDaySchema,
  JournalDayWithSegmentsSchema,
  JournalDaySummarySchema,
  JournalSegmentSchema,
  CreateJournalSegmentSchema,
  CorrectJournalSegmentSchema,
  JournalSegmentWithObservationsSchema,
  ExtractedObservationSchema,
  WriteJournalObservationsSchema,
  JournalObservationSchema,
} from './schemas/journal.js';

import {
  ProposalSchema,
  ProposalWithEvidenceSchema,
  CreateProposalSchema,
  AcceptProposalSchema,
  RejectProposalSchema,
  TaskProposalPayloadSchema,
  LinkProposalPayloadSchema,
} from './schemas/proposal.js';

import {
  ProjectSchema,
  CreateProjectSchema,
  UpdateProjectSchema,
  SharedProjectSchema,
} from './schemas/project.js';

import {
  MilestoneSchema,
  CreateMilestoneSchema,
  UpdateMilestoneSchema,
} from './schemas/milestone.js';

import {
  CommentSchema,
  CreateCommentSchema,
  UpdateCommentSchema,
} from './schemas/comment.js';

import {
  TimeSessionSchema,
  CreateTimeSessionSchema,
  UpdateTimeSessionSchema,
} from './schemas/timeSession.js';

import {
  ProjectMemberSchema,
  CreateProjectMemberSchema,
  UpdateProjectMemberSchema,
  ProjectMemberWithUserSchema,
  InviteProjectMemberSchema,
} from './schemas/projectMember.js';

import {
  OrganizationSchema,
  CreateOrganizationSchema,
  UpdateOrganizationSchema,
  OrganizationMemberWithUserSchema,
  InviteOrganizationMemberSchema,
  UpdateOrganizationMemberSchema,
  OrganizationDomainSchema,
  CreateOrganizationDomainSchema,
  MembershipRequestWithUserSchema,
  OrganizationPreviewSchema,
  OrganizationProfileSchema,
  UserOrganizationSchema,
} from './schemas/organization.js';

import {
  HarnessImageSchema,
  AskRequestSchema,
  BriefingRequestSchema,
  JournalRequestSchema,
  CodeRequestSchema,
  ConductRequestSchema,
  FleetPlanSchema,
  FleetWorkerSchema,
  RepoListRequestSchema,
  ListPrsRequestSchema,
  GetConfigRequestSchema,
  SetConfigRequestSchema,
  IncidentTransitionSchema,
  IncidentTurnSchema,
  IncidentSnapshotSchema,
  IncidentDiagEventSchema,
  IncidentReportRequestSchema,
  IncidentAckResponseSchema,
  DaemonConfigViewSchema,
  DaemonConfigPatchSchema,
  ConfigResponseSchema,
  HarnessRequestSchema,
  ApprovalRequestSchema,
  ApprovalResponseSchema,
  JournalEntrySchema,
  AskResponseSchema,
  BriefingResponseSchema,
  JournalResponseSchema,
  RepoListResponseSchema,
  PrInfoSchema,
  PrListResponseSchema,
  HarnessResponseSchema,
  HarnessStreamEventSchema,
  HarnessMessageSchema,
  DeviceConflictSchema,
  AttentionBoardSchema,
  AttentionBoardEntrySchema,
  AttentionRequestSchema,
  AttentionResponseSchema,
  VoiceDiagChunkSchema,
  VoiceDiagReportRequestSchema,
  VoiceDiagAckResponseSchema,
} from './schemas/harness.js';

export type Task = z.infer<typeof TaskSchema>;
export type CreateTask = z.input<typeof CreateTaskSchema>;
export type UpdateTask = z.infer<typeof UpdateTaskSchema>;

export type User = z.infer<typeof UserSchema>;
export type CreateUser = z.infer<typeof CreateUserSchema>;
export type UpdateUser = z.infer<typeof UpdateUserSchema>;

export type Project = z.infer<typeof ProjectSchema>;
export type CreateProject = z.input<typeof CreateProjectSchema>;
export type UpdateProject = z.infer<typeof UpdateProjectSchema>;
export type SharedProject = z.infer<typeof SharedProjectSchema>;

export type Milestone = z.infer<typeof MilestoneSchema>;
export type CreateMilestone = z.infer<typeof CreateMilestoneSchema>;
export type UpdateMilestone = z.infer<typeof UpdateMilestoneSchema>;

export type Comment = z.infer<typeof CommentSchema>;
export type CreateComment = z.input<typeof CreateCommentSchema>;
export type UpdateComment = z.infer<typeof UpdateCommentSchema>;

export type TimeSession = z.infer<typeof TimeSessionSchema>;
export type CreateTimeSession = z.input<typeof CreateTimeSessionSchema>;
export type UpdateTimeSession = z.infer<typeof UpdateTimeSessionSchema>;

export type ProjectMember = z.infer<typeof ProjectMemberSchema>;
export type CreateProjectMember = z.input<typeof CreateProjectMemberSchema>;
export type UpdateProjectMember = z.infer<typeof UpdateProjectMemberSchema>;
export type ProjectMemberWithUser = z.infer<typeof ProjectMemberWithUserSchema>;
export type InviteProjectMember = z.input<typeof InviteProjectMemberSchema>;

export type ProjectVisibility = (typeof PROJECT_VISIBILITY_VALUES)[number];
export type MemberAccess = (typeof MEMBER_ACCESS_VALUES)[number];
export type ProjectAccess = (typeof PROJECT_ACCESS_VALUES)[number];

export type Organization = z.infer<typeof OrganizationSchema>;
export type CreateOrganization = z.input<typeof CreateOrganizationSchema>;
export type UpdateOrganization = z.infer<typeof UpdateOrganizationSchema>;
export type OrganizationMemberWithUser = z.infer<typeof OrganizationMemberWithUserSchema>;
export type InviteOrganizationMember = z.input<typeof InviteOrganizationMemberSchema>;
export type UpdateOrganizationMember = z.infer<typeof UpdateOrganizationMemberSchema>;
export type OrganizationDomain = z.infer<typeof OrganizationDomainSchema>;
export type CreateOrganizationDomain = z.input<typeof CreateOrganizationDomainSchema>;
export type MembershipRequestWithUser = z.infer<typeof MembershipRequestWithUserSchema>;
export type OrganizationPreview = z.infer<typeof OrganizationPreviewSchema>;
export type OrganizationProfile = z.infer<typeof OrganizationProfileSchema>;
export type UserOrganization = z.infer<typeof UserOrganizationSchema>;

export type OrgRole = (typeof ORG_ROLE_VALUES)[number];
export type OrgEnrollmentMode = (typeof ORG_ENROLLMENT_MODE_VALUES)[number];
export type { OrgCapability } from './constants.js';

// Social (M4). Handle-bearing inputs use z.input because HandleSchema *transforms*
// (normalises case, strips '@'), so the caller's type is a plain string while the
// validated output is the canonical form.
export type PublicUser = z.infer<typeof PublicUserSchema>;
export type PublicProfile = z.infer<typeof PublicProfileSchema>;
export type ClaimHandle = z.input<typeof ClaimHandleSchema>;
export type UpdateProfile = z.input<typeof UpdateProfileSchema>;

export type Connection = z.infer<typeof ConnectionSchema>;
export type CreateConnection = z.input<typeof CreateConnectionSchema>;
export type ConnectionWithUser = z.infer<typeof ConnectionWithUserSchema>;
export type ConnectionStatus = (typeof CONNECTION_STATUS_VALUES)[number];

export type Conversation = z.infer<typeof ConversationSchema>;
export type CreateConversation = z.input<typeof CreateConversationSchema>;
export type ConversationSummary = z.infer<typeof ConversationSummarySchema>;
export type JournalDay = z.infer<typeof JournalDaySchema>;
export type JournalDayWithSegments = z.infer<typeof JournalDayWithSegmentsSchema>;
export type JournalDaySummary = z.infer<typeof JournalDaySummarySchema>;
export type JournalSegment = z.infer<typeof JournalSegmentSchema>;
export type CreateJournalSegment = z.input<typeof CreateJournalSegmentSchema>;
export type CorrectJournalSegment = z.input<typeof CorrectJournalSegmentSchema>;
export type JournalSegmentWithObservations = z.infer<
  typeof JournalSegmentWithObservationsSchema
>;
// `z.input` on the write shapes: the daemon builds these before parsing, so it wants the
// shape it supplies (occurredAt as a string off a model's JSON) not the coerced result.
export type ExtractedObservation = z.input<typeof ExtractedObservationSchema>;
export type WriteJournalObservations = z.input<typeof WriteJournalObservationsSchema>;
export type JournalObservation = z.infer<typeof JournalObservationSchema>;
export type Proposal = z.infer<typeof ProposalSchema>;
export type ProposalWithEvidence = z.infer<typeof ProposalWithEvidenceSchema>;
export type CreateProposal = z.input<typeof CreateProposalSchema>;
export type AcceptProposal = z.input<typeof AcceptProposalSchema>;
export type RejectProposal = z.input<typeof RejectProposalSchema>;
export type TaskProposalPayload = z.infer<typeof TaskProposalPayloadSchema>;
export type LinkProposalPayload = z.infer<typeof LinkProposalPayloadSchema>;
export type Message = z.infer<typeof MessageSchema>;
export type CreateMessage = z.input<typeof CreateMessageSchema>;
export type MessageWithAuthor = z.infer<typeof MessageWithAuthorSchema>;

// Lucid harness wire contract (M6)
export type SenderKind = (typeof SENDER_KINDS)[number];
export type HarnessRequestKind = (typeof HARNESS_REQUEST_KINDS)[number];

// Where a coding turn runs (#121): a linked worktree, or the user's checkout itself.
export type WorkspaceMode = (typeof WORKSPACE_MODES)[number];

// Per-variant inputs use z.input so client-set defaults (senderKind) stay
// optional at construction; the validated union (HarnessRequest) has them filled.
export type HarnessImage = z.infer<typeof HarnessImageSchema>;
export type AskRequest = z.input<typeof AskRequestSchema>;
export type BriefingRequest = z.input<typeof BriefingRequestSchema>;
export type JournalRequest = z.input<typeof JournalRequestSchema>;
export type CodeRequest = z.input<typeof CodeRequestSchema>;
export type ConductRequest = z.input<typeof ConductRequestSchema>;
export type FleetPlan = z.infer<typeof FleetPlanSchema>;
export type FleetWorker = z.infer<typeof FleetWorkerSchema>;
export type RepoListRequest = z.input<typeof RepoListRequestSchema>;
export type RepoListResponse = z.infer<typeof RepoListResponseSchema>;
export type ListPrsRequest = z.input<typeof ListPrsRequestSchema>;
export type PrInfo = z.infer<typeof PrInfoSchema>;
export type PrListResponse = z.infer<typeof PrListResponseSchema>;
export type GetConfigRequest = z.input<typeof GetConfigRequestSchema>;
export type SetConfigRequest = z.input<typeof SetConfigRequestSchema>;
export type DaemonConfigView = z.infer<typeof DaemonConfigViewSchema>;
export type DaemonConfigPatch = z.infer<typeof DaemonConfigPatchSchema>;
export type ConfigResponse = z.infer<typeof ConfigResponseSchema>;
export type IncidentTransition = z.infer<typeof IncidentTransitionSchema>;
export type IncidentTurn = z.infer<typeof IncidentTurnSchema>;
export type IncidentSnapshot = z.infer<typeof IncidentSnapshotSchema>;
export type IncidentDiagEvent = z.infer<typeof IncidentDiagEventSchema>;
export type IncidentReportRequest = z.input<typeof IncidentReportRequestSchema>;
export type IncidentAckResponse = z.infer<typeof IncidentAckResponseSchema>;
export type VoiceDiagChunk = z.infer<typeof VoiceDiagChunkSchema>;
export type VoiceDiagReportRequest = z.input<
  typeof VoiceDiagReportRequestSchema
>;
export type VoiceDiagAckResponse = z.infer<typeof VoiceDiagAckResponseSchema>;
export type HarnessRequest = z.infer<typeof HarnessRequestSchema>;
export type HarnessRequestInput = z.input<typeof HarnessRequestSchema>;

// Approval control channel (M7 permission bridge)
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];
export type ApprovalRequest = z.infer<typeof ApprovalRequestSchema>;
export type ApprovalResponse = z.infer<typeof ApprovalResponseSchema>;

export type JournalEntry = z.infer<typeof JournalEntrySchema>;
export type AskResponse = z.infer<typeof AskResponseSchema>;
export type BriefingResponse = z.infer<typeof BriefingResponseSchema>;
export type JournalResponse = z.infer<typeof JournalResponseSchema>;
export type HarnessResponse = z.infer<typeof HarnessResponseSchema>;
export type HarnessStreamEvent = z.infer<typeof HarnessStreamEventSchema>;
export type HarnessMessage = z.infer<typeof HarnessMessageSchema>;

// Server → phone: a second device wants this user's single phone slot (#221).
export type DeviceConflict = z.infer<typeof DeviceConflictSchema>;

// Daemon → phone attention board (#320) — unsolicited, no requestId, not part of a turn.
export type AttentionBoard = z.infer<typeof AttentionBoardSchema>;
export type AttentionBoardEntry = z.infer<typeof AttentionBoardEntrySchema>;
export type AttentionRequest = z.infer<typeof AttentionRequestSchema>;
export type AttentionResponse = z.infer<typeof AttentionResponseSchema>;

export type RequestKind = z.infer<typeof RequestSchema>['kind'];
export type Request = z.infer<typeof RequestSchema>;
export type CreateRequest = z.infer<typeof CreateRequestSchema>;
export type UpdateRequest = z.infer<typeof UpdateRequestSchema>;
export type RequestWithTask = z.infer<typeof RequestWithTaskSchema>;

export type Notification = z.infer<typeof NotificationSchema>;
export type NotificationKind = Notification['kind'];
export type NotificationTarget = Notification['targetType'];

export type CreateInvitation = z.infer<typeof CreateInvitationSchema>;
export type Invitation = z.infer<typeof InvitationSchema>;
export type InvitationPreview = z.infer<typeof InvitationPreviewSchema>;
