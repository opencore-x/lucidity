// Prompt assembly (Lucid's "brain" — pure, stateless)
export {
  buildBriefingPrompt,
  buildAttentionBoardPrompt,
  splitBriefingOutput,
  parseBoards,
  BOARD_DELIMITER,
  FLAGGED_PRIORITY_MAX,
} from './prompts/briefing.js';
export type { BuildBriefingPromptInput, BriefingPrompt, AttentionBoardEntry } from './prompts/briefing.js';
export { buildMemoryReflectionPrompt } from './prompts/reflection.js';
export type { BuildMemoryReflectionPromptInput, ReflectionPrompt } from './prompts/reflection.js';
export { buildChatSystemPrompt, buildChatToolsNote } from './prompts/chat.js';
export type { BuildChatSystemPromptInput } from './prompts/chat.js';
export {
  buildExtractionPrompt,
  parseExtractionOutput,
  locateQuote,
  resolveObservations,
} from './prompts/extraction.js';
export type {
  BuildExtractionPromptInput,
  ExtractionPrompt,
  ExtractionCatalogue,
  CatalogueEntry,
  RawObservation,
  ResolvedObservation,
  ResolveResult,
} from './prompts/extraction.js';
export { buildJournalDigest } from './journal/digest.js';
export type {
  BuildJournalDigestInput,
  JournalDigest,
  DigestDay,
  DigestSegment,
} from './journal/digest.js';
export { loadJournalContext } from './journal/context.js';
export type { LoadJournalContextOptions } from './journal/context.js';
export { buildWeeklyReviewPrompt } from './prompts/weeklyReview.js';
export type {
  BuildWeeklyReviewPromptInput,
  WeeklyReviewPrompt,
  WeeklyReviewStats,
} from './prompts/weeklyReview.js';

// Memory (durable facts) — pure helpers
export { parseFacts, mergeFacts, renderMemoryFile } from './memory/merge.js';

// Persona
export { loadDefaultPersona } from './persona/index.js';

// Executor seam
export type { ExecutionSettingsReport, AgentExecutor, ExecutorRunInput, ExecutorResult, ExecutorStreamEvent, ExecutorImage } from './executor/types.js';
export { ClaudeCodeExecutor } from './executor/claudeCode.js';
export type { ClaudeCodeExecutorOptions } from './executor/claudeCode.js';
export {
  EXPECTED_CLI_VERSION,
  checkCliVersion,
  parseCliVersion,
  probeCliVersion,
} from './executor/cliVersion.js';
export type { CliVersion, CliVersionCheck, CliVersionStatus } from './executor/cliVersion.js';

// Harness seam — the one callable surface both transports invoke (ask/briefing/journal)
export { createLucidHarness } from './harness/index.js';
export type {
  LucidHarnessDeps,
  LucidHarness,
  AskInput,
  BriefingInput,
  HarnessReply,
  JournalQuery,
  JournalResult,
  JournalSource,
} from './harness/index.js';

// API client
export { createApiClient } from './client.js';
export type { ApiClient, ApiClientConfig } from './client.js';

export { ClaudeAgentExecutor, CLAUDE_AGENT_SDK_VERSION } from './executor/claudeAgent.js';
export type { UsageOptions } from './executor/usage.js';
export { CodexExecutor } from './executor/codex.js';
export { SteeringDeliveryUnknown, TurnNotRunningError } from './executor/liveTurns.js';
export { CODEX_RUNTIME_VERSION, CodexRpcError, CodexRpc, initializeCodex, bundledCodexEntrypoint, codexSubscriptionEnv,
  CodexAccountLookupError, readCodexAccount, codexWorkspaceId,
  unstartedConnectionFailure } from './executor/codexRpc.js';
export { ProviderRouter, encodeSession, decodeSession } from './executor/providerRouter.js';
export type { BackgroundRelease, SteeringState, SteeringOptions, AgentProvider, ExecutorApproval, ExecutorModel, ProviderRunRef, ProviderInspection } from './executor/types.js';
export { HealthAwareExecutor, providerFailure } from './executor/health.js';
export { ProviderError, providerErrorFields } from './executor/providerError.js';
export { ProviderFallback } from './executor/fallback.js';
export type { ProviderMove } from './executor/fallback.js';
export { ExecutionOwnership, OwnedExecutor } from './executor/ownership.js';

// Bounded decisions, independent of subscription-backed chat/coding executors.
export * from '@lucidity/decisions';

export { resolveSessionRetention } from './executor/sessionRetention.js';
export type { SessionRetention, SessionEvent, SessionObserver } from './executor/sessionRetention.js';
export { RECALL_GUIDANCE, RECALL_OUTPUT_GUIDANCE, RECALL_LOOKUP_GUIDANCE, withCurrentContext } from './prompts/recall.js';

export { claudeLoginBinary, isolatedClaudeEnv } from "./executor/providerLogin.js";
