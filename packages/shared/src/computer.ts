import { z } from 'zod';

/** Additive v1 contract. Feature names, not app release numbers, gate operations. */
export const COMPUTER_PROTOCOL = 1;
export const ControlDeviceProfileSchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(['phone', 'tablet', 'desktop']),
  // Client-reported local service identity for display grouping only, never authorization.
  localComputerId: z.string().min(1).max(128).optional(),
});
export type ControlDeviceProfile = z.infer<typeof ControlDeviceProfileSchema>;
export const ControlDeviceSchema = ControlDeviceProfileSchema.extend({
  id: z.string().min(1).max(128),
  connected: z.boolean(),
});
export type ControlDevice = z.infer<typeof ControlDeviceSchema>;
export const ComputerSchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  pairedAt: z.string().datetime(),
  lastSeenAt: z.string().datetime(),
});
export type Computer = z.infer<typeof ComputerSchema>;
export const ProviderHealthSchema = z.object({
  /** Readiness is resolved per profile at dispatch, not from this provider-wide summary. */
  accountScoped: z.boolean().optional(),
  auth: z.enum(['unknown', 'checking', 'authenticated', 'login_required']),
  allowance: z.enum(['unknown', 'available', 'exhausted']),
  // Only safe, actionable descriptions; never raw provider errors or credentials.
  problem: z.enum(['login', 'allowance', 'unavailable']).optional(),
  checkedAt: z.string().datetime().optional(),
});
export type ProviderHealth = z.infer<typeof ProviderHealthSchema>;
export type ComputerProvider = 'claude' | 'codex';

// Bound the whole list in UTF-16 code units, including repeated names, before
// allocating a set. New capabilities must survive even when a client doesn't
// know them yet. Never truncate a list used to decide whether work can start.
export const ComputerFeaturesSchema = z.custom<string[]>((value) => {
  if (!Array.isArray(value)) return false;
  let remaining = 16 * 1024;
  for (const name of value) {
    if (typeof name !== 'string' || name.length > 80 || !name.trim()) return false;
    remaining -= name.length;
    if (remaining < 0) return false;
  }
  return true;
}, 'Invalid or oversized computer feature list').transform(names => [...new Set(names)]);

export const ComputerRuntimeSchema = z.object({
  appVersion: z.string().trim().min(1).max(120).optional(),
  protocol: z.number().int().positive(),
  managedUpdates: z.literal(1).optional(),
  features: ComputerFeaturesSchema,
  permissions: z.array(z.string().max(80)).max(64),
  providers: z.object({
    claude: ProviderHealthSchema,
    codex: ProviderHealthSchema,
  }),
  defaults: z.object({
    chat: z.enum(['claude', 'codex']),
    code: z.enum(['claude', 'codex']),
  }),
});
export type ComputerRuntime = z.infer<typeof ComputerRuntimeSchema>;
/** A computer warning the relay turns into a phone notification. */
export const ComputerAlertSchema = z.object({
  type: z.literal('computer_alert'),
  /** Very little space left, or a write that just failed for lack of it. */
  alert: z.enum(['disk_low', 'disk_full']),
  computerId: z.string().min(1).max(128),
  freeBytes: z.number().int().nonnegative(),
  checkedAt: z.number().int().positive(),
});
export type ComputerAlert = z.infer<typeof ComputerAlertSchema>;
export const ComputerHelloSchema = z.object({
  type: z.literal('computer_hello'),
  id: z.string().min(1).max(128),
  name: z.string().trim().min(1).max(120),
  runtime: ComputerRuntimeSchema,
});
/**
 * What the hosted relay lets through, taken from the schemas it validates with. A command or a
 * field the relay does not know is rejected or silently dropped, so an app that is newer than the
 * relay needs this to tell which of its features will work.
 */
export const RelayCapabilitiesSchema = z.object({
  /** Request kinds the relay accepts. */
  kinds: z.array(z.string().max(60)).max(128),
  /** Settings keys retained by the relay on a setConfig request. */
  configFields: z.array(z.string().max(60)).max(128).optional(),
  /** Provider-account actions the relay accepts, each with the fields it keeps. */
  providerAccounts: z.record(z.string().max(60), z.array(z.string().max(60)).max(32)),
});
export type RelayCapabilities = z.infer<typeof RelayCapabilitiesSchema>;
export const ComputerPresenceSchema = z.object({
  type: z.literal('presence'),
  readOnly: z.boolean().optional(),
  automaticControl: z.literal(1).optional(),
  guardedCodeSend: z.literal(1).optional(),
  guardedFileUpload: z.literal(1).optional(),
  controlRevision: z.number().int().nonnegative().optional(),
  daemonConnected: z.boolean(),
  machine: z.string().nullable().optional(),
  // Undefined means an older relay or failed lookup; null means verified never paired.
  computer: ComputerSchema.nullable().optional(),
  runtime: ComputerRuntimeSchema.nullable().optional(),
  deviceId: z.string().max(128).optional(),
  controllerId: z.string().max(128).nullable().optional(),
  devices: z.array(ControlDeviceSchema).max(32).optional(),
  // Absent from a relay that predates it. One this build cannot read counts as absent, not as a broken presence.
  relay: RelayCapabilitiesSchema.optional().catch(undefined),
});
export type ComputerPresence = z.infer<typeof ComputerPresenceSchema>;
export type ComputerFeature =
  | 'file-attachments'
  | 'chat-attachments'
  | 'attachment-peer'
  | 'pasted-text-previews'
  | 'file-upload'
  | 'image-uploads'
  | 'video-upload'
  | 'checkout-history'
  | 'workspaces'
  | 'workspace-io'
  | 'workspace-models'
  /** Workspace `create-role`: a new Orchestrator, or a Worker attached to one before its first message. */
  | 'worktree-roles'
  | 'repo-settings'
  | 'worktree-delete'
  | 'turn-queue'
  | 'provider-handoff'
  | 'provider-fallback'
  | 'queue-pause'
  | 'repository-requests'
  | 'repository-request-images'
  | 'queue-control'
  | 'queue-reorder'
  | 'queue-draft'
  | 'day-plan'
  | 'ask'
  /** Ask honours a per-request model and effort (`modelPreferences`). */
  | 'ask-models'
  | 'code'
  | 'briefing'
  | 'attention'
  | 'provider-accounts'
  | 'models'
  | 'usage'
  | 'account-usage'
  | 'commands'
  | 'mcp-status'
  | 'steer'
  | 'permission'
  | 'progress-check'
  | 'pull'
  | 'repos'
  | 'prs'
  | 'clone'
  | 'getConfig'
  | 'getAutomations'
  | 'automation'
  | 'setConfig'
  | 'journal'
  | 'incident'
  | 'voice-diag'
  | 'transcribe'
  | 'voice-capture'
  | 'voice-capture-status'
  | 'cancel';
export type Availability = {
  state:
    | 'checking'
    | 'network'
    | 'never_paired'
    | 'offline'
    | 'update'
    | 'permission'
    | 'other_device'
    | 'provider'
    | 'ready';
  title: string;
  detail: string;
  canSend: boolean;
};
export const INFERENCE_FEATURES = new Set<string>([
  'ask',
  'day-plan',
  'code',
  'briefing',
  'attention',
]);
export function computerAvailability(
  presence: ComputerPresence | null,
  network: 'checking' | 'online' | 'offline',
  feature: string = 'ask',
  provider?: ComputerProvider,
): Availability {
  const blocked = (
    state: Availability['state'],
    title: string,
    detail: string,
  ): Availability => ({ state, title, detail, canSend: false });
  if (network === 'offline')
    return blocked(
      'network',
      'Cannot reach Lucidity',
      'Check your phone’s connection. Computer and provider status cannot be refreshed. Your draft and saved output stay here.',
    );
  if (network === 'checking' || !presence)
    return blocked(
      'checking',
      'Checking connection…',
      'Your draft stays editable while Lucidity checks availability.',
    );
  if (!presence.daemonConnected) {
    if (presence.computer === null)
      return blocked(
        'never_paired',
        'Connect a computer',
        'Optional: add AI conversations, local files, coding, and scheduled agent work. Tasks, projects, collaboration, and journal storage work through Lucidity without a computer.',
      );
    if (!presence.computer)
      return blocked(
        'checking',
        'Computer status unknown',
        'Reconnect to check whether a computer has been connected to this account.',
      );
    return blocked(
      'offline',
      `${presence.computer.name} is offline`,
      `Last seen ${presence.computer.lastSeenAt}. Open Lucidity on that computer when you want to run AI work. Your draft and saved output stay here.`,
    );
  }
  if (
    presence.readOnly &&
    ![
      'pull',
      'getConfig',
      'getAutomations',
      'models',
      'usage', 'account-usage',
      'commands',
      'mcp-status',
      'repos',
      'prs',
      'journal',
    ].includes(feature)
  )
    return blocked(
      'other_device',
      'Another device is in control',
      'Only one device can send messages or approve actions at a time. Choose “Use on this device” to switch control here.',
    );
  const runtime = presence.runtime;
  if (
    !runtime ||
    runtime.protocol !== COMPUTER_PROTOCOL ||
    !runtime.features.includes(feature)
  )
    return blocked(
      'update',
      'Computer update required',
      `Update Lucidity on ${presence.computer?.name ?? presence.machine ?? 'your computer'} to use this feature. Other compatible features remain available.`,
    );
  if (
    ['code', 'repos', 'prs'].includes(feature) &&
    !runtime.permissions.includes('coding')
  )
    return blocked(
      'permission',
      'Workspace access required',
      'Add an approved repository on your computer before using coding features.',
    );
  if (feature === 'clone' && !runtime.permissions.includes('clone'))
    return blocked(
      'permission',
      'Workspace access required',
      'Configure a workspace folder on your computer before cloning repositories.',
    );
  if (INFERENCE_FEATURES.has(feature)) {
    const loadouts = runtime.features.includes('model-loadouts');
    if (loadouts && !provider) return { state: 'ready', title: 'Ready', detail: 'Lucidity selects an available model from your loadout.', canSend: true };
    const selected =
      provider ?? runtime.defaults[feature === 'ask' ? 'chat' : 'code'];
    const health = runtime.providers[selected];
    if (health.accountScoped) return { state: 'ready', title: 'Account selected for this work',
      detail: 'Lucidity verifies the assigned account before sending. Organization rules prevent automatic account switching.', canSend: true };
    const label = selected === 'claude' ? 'Claude' : 'Codex';
    const other = selected === 'claude' ? 'codex' : 'claude';
    const alternate = runtime.providers[other];
    if (!loadouts && runtime.features.includes('provider-fallback') &&
      (health.auth !== 'authenticated' || health.allowance === 'exhausted' || health.problem) &&
      alternate.auth === 'authenticated' && alternate.allowance !== 'exhausted' && !alternate.problem) {
      return { state: 'ready', title: `${other === 'claude' ? 'Claude' : 'Codex'} available`,
        detail: 'Lucidity can use the other provider when it can safely carry the request and conversation history.', canSend: true };
    }
    if (health.auth === 'checking')
      return blocked(
        'provider',
        `${label} check in progress`,
        `Lucidity is checking ${label} on your computer. Wait for the check to finish, then retry. Your provider choice and draft are kept.`,
      );
    if (health.auth === 'login_required' || health.problem === 'login')
      return blocked(
        'provider',
        `${label} needs sign-in`,
        `Sign in to ${label} on your computer, then retry the provider check. Your provider choice and draft are kept.`,
      );
    if (health.allowance === 'exhausted' || health.problem === 'allowance')
      return blocked(
        'provider',
        `${label} allowance used up`,
        `Check your ${label} subscription limits on your computer. Retry after allowance resets. Your provider choice and draft are kept.`,
      );
    if (health.problem === 'unavailable')
      return blocked(
        'provider',
        `${label} check failed`,
        `Lucidity could not finish the ${label} provider check. Retry the check on your computer. The cause has not been identified; your provider choice and draft are kept.`,
      );
    if (health.auth !== 'authenticated' || health.problem)
      return blocked(
        'provider',
        `${label} needs a check`,
        `Check ${label} on your computer, then retry. Lucidity has not confirmed that this provider is ready.`,
      );
    return {
      state: 'ready',
      title: `${label} connected`,
      detail:
        health.allowance === 'available'
          ? 'Ready to send. Provider limits can change.'
          : 'Sign-in checked. Remaining inference allowance is unknown; sending uses your subscription.',
      canSend: true,
    };
  }
  return {
    state: 'ready',
    title: 'Computer connected',
    detail: 'This feature is available.',
    canSend: true,
  };
}

/** Session affinity can be read in RN without importing Node Buffer. Legacy IDs are Claude. */
export function sessionProvider(resume?: string): ComputerProvider | undefined {
  return sessionPreferences(resume)?.provider;
}

/** Saved overrides are needed when a conversation keeps a different provider from settings. */
export function sessionPreferences(resume?: string):
  | { provider: ComputerProvider; model?: string; effort?: string }
  | undefined {
  if (!resume) return undefined;
  if (!resume.startsWith('lucidity-session:')) return { provider: 'claude' };
  try {
    const encoded = resume
      .slice('lucidity-session:'.length)
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    const session = JSON.parse(atob(encoded));
    if (session.provider !== 'codex' && session.provider !== 'claude') return undefined;
    return {
      provider: session.provider,
      model: typeof session.model === 'string' ? session.model : undefined,
      effort: typeof session.effort === 'string' ? session.effort : undefined,
    };
  } catch {
    return undefined;
  }
}
