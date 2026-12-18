import { z } from 'zod';

/** Independent of COMPUTER_PROTOCOL: keep recovery usable across AI protocol changes. */
export const DAEMON_UPDATE_PROTOCOL = 1;
export const DaemonVersionSchema = z.string().regex(/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/);
// A socket opening alone does not prove that the relay accepted its credentials.
export const DaemonUpdateProbeSchema = z.object({
  type: z.literal('daemon_update_probe'),
  protocol: z.literal(DAEMON_UPDATE_PROTOCOL),
  nonce: z.string().uuid(),
  version: DaemonVersionSchema,
}).strict();
export const DaemonUpdateReadySchema = DaemonUpdateProbeSchema.extend({
  type: z.literal('daemon_update_ready'),
  // Only returned to daemons requesting a registered route. Old readers are strict.
  computerId: z.string().min(1).max(128).optional(),
});
export const DaemonUpdateChannelSchema = z.enum(['internal', 'beta', 'stable']);
export type DaemonUpdateChannel = z.infer<typeof DaemonUpdateChannelSchema>;

export function compareDaemonVersions(left: string, right: string): number {
  const a = DaemonVersionSchema.parse(left).split('.').map(Number);
  const b = DaemonVersionSchema.parse(right).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const difference = a[i]! - b[i]!;
    if (difference) return Math.sign(difference);
  }
  return 0;
}

export const DaemonPlatformSchema = z.enum(['darwin-arm64', 'darwin-x64', 'win32-x64', 'win32-arm64', 'linux-x64', 'linux-arm64']);
/** The signed catalog authorizes this exact HTTPS artifact; redirects are never followed. */
export const DaemonRuntimeArchiveSchema = z.object({
  archiveUrl: z.string().max(1000).refine(value => {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
        && url.href === value && url.pathname.endsWith('.tgz')
        && url.hostname !== 'registry.npmjs.org';
    } catch { return false; }
  }, 'Expected a direct credential-free HTTPS runtime archive URL outside npm'),
  integrity: z.string().regex(/^sha512-[A-Za-z0-9+/]{86}==$/),
  bytes: z.number().int().min(1).max(1024 * 1024 * 1024),
}).strict();
export type DaemonRuntimeArchive = z.infer<typeof DaemonRuntimeArchiveSchema>;

export const DaemonReleaseSchema = z.object({
  version: DaemonVersionSchema,
  // No arbitrary download origins, redirects, credentials or URL parameters.
  archiveUrl: z.string().max(300),
  integrity: z.string().regex(/^sha512-[A-Za-z0-9+/]{86}==$/),
  bytes: z.number().int().min(1).max(512 * 1024 * 1024),
  platforms: z.array(DaemonPlatformSchema).min(1).max(6).refine(values => new Set(values).size === values.length),
  // Optional only for historical declarations and bundled first-install receipts.
  runtimeArchives: z.partialRecord(DaemonPlatformSchema, DaemonRuntimeArchiveSchema).optional(),
  nodeMinimum: DaemonVersionSchema,
  updateProtocol: z.number().int().positive(),
  // Equal epochs promise both releases can read each other's persisted state.
  stateEpoch: z.number().int().nonnegative(),
}).strict().refine((release) => release.archiveUrl ===
  `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${release.version}.tgz`,
{ message: 'Expected the exact public Lucidity npm archive URL' }).superRefine((release, ctx) => {
  if (release.runtimeArchives && (Object.keys(release.runtimeArchives).length !== release.platforms.length
      || release.platforms.some(platform => !release.runtimeArchives![platform])))
    ctx.addIssue({ code: 'custom', message: 'Runtime archives must cover exactly the declared platforms' });
});
export type DaemonRelease = z.infer<typeof DaemonReleaseSchema>;

export const DaemonReleaseManifestSchema = z.object({
  schema: z.literal(1),
  channel: DaemonUpdateChannelSchema,
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  issuedAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  minimumVersion: DaemonVersionSchema,
  withdrawnVersions: z.array(DaemonVersionSchema).max(1000),
  // Null pauses distribution without clearing the supported minimum.
  release: DaemonReleaseSchema.nullable(),
  rollout: z.object({
    percent: z.number().int().min(0).max(100),
    salt: z.string().min(1).max(100),
  }).strict(),
}).strict().superRefine((manifest, ctx) => {
  const issued = Date.parse(manifest.issuedAt);
  const expires = Date.parse(manifest.expiresAt);
  if (expires <= issued || expires - issued > 30 * 24 * 60 * 60_000)
    ctx.addIssue({ code: 'custom', message: 'Manifest validity must be between zero and 30 days' });
  if (manifest.release && (compareDaemonVersions(manifest.release.version, manifest.minimumVersion) < 0 ||
      manifest.withdrawnVersions.includes(manifest.release.version)))
    ctx.addIssue({ code: 'custom', message: 'Offered release must be supported and not withdrawn' });
});
export type DaemonReleaseManifest = z.infer<typeof DaemonReleaseManifestSchema>;

export const DaemonUpdateStatusSchema = z.object({
  protocol: z.literal(DAEMON_UPDATE_PROTOCOL),
  installedVersion: DaemonVersionSchema,
  targetVersion: DaemonVersionSchema.optional(),
  phase: z.enum(['current', 'checking', 'downloading', 'waiting_for_work', 'restarting', 'verifying', 'rolled_back', 'blocked']),
  required: z.boolean(),
  problem: z.enum(['network', 'verification', 'runtime', 'state_migration', 'startup', 'manual_recovery']).optional(),
});
export type DaemonUpdateStatus = z.infer<typeof DaemonUpdateStatusSchema>;

export interface DaemonInstallation {
  version: string;
  channel: DaemonUpdateChannel;
  managed: boolean;
  platform: string;
  nodeVersion: string;
  stateEpoch: number;
  updateProtocol: number;
  /** Deterministic installation bucket in [0, 100), computed with manifest salt. */
  rolloutBucket: number;
  failedVersions: readonly string[];
}
export interface DaemonUpdateDecision {
  action: 'none' | 'stage' | 'blocked' | 'unmanaged';
  required: boolean;
  allowNewWork: boolean;
  reason: 'current' | 'rollout' | 'update' | 'unmanaged' | 'no_release' | 'platform' | 'runtime' | 'state_migration' | 'failed_release' | 'downgrade' | 'no_client_requirement';
}

export function daemonVersionSupported(version: string, manifest: DaemonReleaseManifest): boolean {
  return compareDaemonVersions(version, manifest.minimumVersion) >= 0 && !manifest.withdrawnVersions.includes(version);
}

/** Call only after authenticating and freshness-checking the manifest. */
export function decideDaemonUpdate(manifest: DaemonReleaseManifest, installed: DaemonInstallation, clientRequested = false): DaemonUpdateDecision {
  DaemonVersionSchema.parse(installed.version);
  DaemonVersionSchema.parse(installed.nodeVersion);
  if (manifest.channel !== installed.channel) throw new Error('Update channel mismatch');
  if (!Number.isFinite(installed.rolloutBucket) || installed.rolloutBucket < 0 || installed.rolloutBucket >= 100)
    throw new Error('Invalid rollout bucket');
  const required = !daemonVersionSupported(installed.version, manifest);
  const decision = (action: DaemonUpdateDecision['action'], reason: DaemonUpdateDecision['reason']): DaemonUpdateDecision =>
    ({ action, reason, required, allowNewWork: !required });
  if (!installed.managed) return decision('unmanaged', 'unmanaged');
  if (!required && !clientRequested) return decision('none', 'no_client_requirement');
  const release = manifest.release;
  if (!release) return decision(required ? 'blocked' : 'none', 'no_release');
  const order = compareDaemonVersions(release.version, installed.version);
  if (order === 0) return decision('none', 'current');
  if (order < 0) return decision(required ? 'blocked' : 'none', 'downgrade');
  if (!required && installed.rolloutBucket >= manifest.rollout.percent) return decision('none', 'rollout');
  if (!release.platforms.includes(installed.platform as DaemonRelease['platforms'][number])) return decision('blocked', 'platform');
  if (compareDaemonVersions(installed.nodeVersion, release.nodeMinimum) < 0 || release.updateProtocol !== installed.updateProtocol)
    return decision('blocked', 'runtime');
  if (release.stateEpoch !== installed.stateEpoch) return decision('blocked', 'state_migration');
  if (installed.failedVersions.includes(release.version)) return decision('blocked', 'failed_release');
  return decision('stage', 'update');
}
