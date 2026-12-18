import { z } from 'zod';
import { ComputerFeaturesSchema } from './computer.js';
import {
  DaemonReleaseSchema, DaemonReleaseManifestSchema, DaemonUpdateChannelSchema, DaemonVersionSchema,
  compareDaemonVersions, decideDaemonUpdate, type DaemonInstallation, type DaemonRelease, type DaemonUpdateDecision,
} from './daemonUpdates.js';

const ProtocolsSchema = z.array(z.number().int().positive().max(1000)).min(1).max(16)
  .refine((values) => new Set(values).size === values.length, 'Duplicate protocol');
export const ClientReleaseSchema = z.object({
  // Immutable identity includes native build and OTA revision, not only the display version.
  id: z.string().regex(/^[a-zA-Z0-9._-]{1,120}$/),
  generation: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  platform: z.enum(['ios', 'android', 'macos', 'windows']),
  appVersion: DaemonVersionSchema,
  protocols: ProtocolsSchema,
  minimumDaemon: DaemonVersionSchema,
  recommendedDaemon: DaemonVersionSchema,
  supported: z.boolean(),
}).strict().refine((release) => compareDaemonVersions(release.recommendedDaemon, release.minimumDaemon) >= 0,
{ message: 'Recommended daemon must meet the client minimum' });
export type ClientRelease = z.infer<typeof ClientReleaseSchema>;
/** Retained for existing mobile consumers. */
export const MobileReleaseSchema = ClientReleaseSchema;
export type MobileRelease = ClientRelease;

export const CompatibleDaemonSchema = z.object({
  artifact: DaemonReleaseSchema,
  clientProtocols: ProtocolsSchema,
  serverProtocols: ProtocolsSchema,
  features: ComputerFeaturesSchema,
}).strict();
export type CompatibleDaemon = z.infer<typeof CompatibleDaemonSchema>;

/** Highest mutually understood protocol. Features still need their own capability check. */
export function negotiateComputerProtocol(client: readonly number[], daemon: readonly number[]): number | null {
  const common = client.filter((protocol) => daemon.includes(protocol));
  return common.length ? Math.max(...common) : null;
}

export const ReleaseCatalogSchema = z.object({
  schema: z.literal(2), channel: DaemonUpdateChannelSchema,
  sequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  issuedAt: z.string().datetime(), expiresAt: z.string().datetime(),
  minimumVersion: DaemonVersionSchema,
  withdrawnVersions: z.array(DaemonVersionSchema).max(1000),
  distributionPaused: z.boolean(),
  serverProtocols: ProtocolsSchema,
  rollout: z.object({ percent: z.number().int().min(0).max(100), salt: z.string().min(1).max(100) }).strict(),
  clients: z.array(ClientReleaseSchema).max(512),
  daemons: z.array(CompatibleDaemonSchema).min(1).max(128),
}).strict().superRefine((catalog, ctx) => {
  const invalid = (message: string) => ctx.addIssue({ code: 'custom', message });
  const lifetime = Date.parse(catalog.expiresAt) - Date.parse(catalog.issuedAt);
  if (lifetime <= 0 || lifetime > 30 * 86400_000) invalid('Catalog validity must be between zero and 30 days');
  if (new Set(catalog.clients.map((release) => release.id)).size !== catalog.clients.length) invalid('Duplicate client release ID');
  if (new Set(catalog.clients.map((release) => `${release.platform}:${release.generation}`)).size !== catalog.clients.length)
    invalid('Duplicate client release generation');
  if (new Set(catalog.daemons.map((release) => release.artifact.version)).size !== catalog.daemons.length) invalid('Duplicate daemon version');
  for (const client of catalog.clients.filter((release) => release.supported)) {
    const recommended = catalog.daemons.find((release) => release.artifact.version === client.recommendedDaemon);
    if (!recommended || negotiateComputerProtocol(client.protocols, recommended.clientProtocols) === null)
      invalid(`Client release ${client.id} needs a declared compatible recommendation`);
  }
});
export type ReleaseCatalog = z.infer<typeof ReleaseCatalogSchema>;
export const DaemonUpdatePolicySchema = z.union([DaemonReleaseManifestSchema, ReleaseCatalogSchema]);
export type DaemonUpdatePolicy = z.infer<typeof DaemonUpdatePolicySchema>;

/** Retire releases explicitly; removing and later reusing an identity must not rewrite history. */
export function assertCatalogEvolution(previous: ReleaseCatalog, next: ReleaseCatalog): void {
  if (previous.channel !== next.channel) throw new Error('Release channel mismatch');
  for (const old of previous.clients) {
    const current = next.clients.find((client) => client.id === old.id);
    if (!current) throw new Error('Published client releases must be retained or explicitly retired');
    if (JSON.stringify({ ...old, supported: true }) !== JSON.stringify({ ...current, supported: true }))
      throw new Error('Published client compatibility declarations are immutable');
  }
  for (const old of previous.daemons) {
    const current = next.daemons.find((daemon) => daemon.artifact.version === old.artifact.version);
    if (!current || JSON.stringify(old) !== JSON.stringify(current))
      throw new Error('Published daemon compatibility declarations are immutable');
  }
}

export const ComputerClientSchema = z.object({
  deviceId: z.string().min(1).max(128),
  releaseId: z.string().regex(/^[a-zA-Z0-9._-]{1,120}$/),
}).strict();
export type ComputerClient = z.infer<typeof ComputerClientSchema>;
export type DeviceCompatibility = ComputerClient & {
  state: 'ready' | 'update_app' | 'update_computer' | 'unknown_release';
  protocol: number | null;
};
export type CoordinatedUpdateDecision = Omit<DaemonUpdateDecision, 'reason'> & {
  reason: DaemonUpdateDecision['reason'] | 'unknown_client' | 'unknown_daemon' | 'compatibility_conflict' | 'distribution_paused' | 'missing_capability';
  target: DaemonRelease | null;
  devices: DeviceCompatibility[];
};

export function catalogDaemonSupported(catalog: ReleaseCatalog, version: string): boolean {
  const daemon = catalog.daemons.find((entry) => entry.artifact.version === version);
  return Boolean(daemon && compareDaemonVersions(version, catalog.minimumVersion) >= 0 &&
    !catalog.withdrawnVersions.includes(version) && negotiateComputerProtocol(daemon.serverProtocols, catalog.serverProtocols) !== null);
}

function supportsClient(daemon: CompatibleDaemon, client: ClientRelease): boolean {
  return compareDaemonVersions(daemon.artifact.version, client.minimumDaemon) >= 0 &&
    negotiateComputerProtocol(client.protocols, daemon.clientProtocols) !== null;
}

export function computerClientCompatibility(catalog: ReleaseCatalog, version: string, devices: readonly ComputerClient[]): DeviceCompatibility[] {
  const daemon = catalog.daemons.find((entry) => entry.artifact.version === version);
  return devices.map((device) => {
    const client = catalog.clients.find((entry) => entry.id === device.releaseId);
    const protocol = daemon && client ? negotiateComputerProtocol(client.protocols, daemon.clientProtocols) : null;
    const state = !client ? 'unknown_release' : !client.supported ? 'update_app' :
      daemon && catalogDaemonSupported(catalog, version) && supportsClient(daemon, client) ? 'ready' : 'update_computer';
    return { ...device, state, protocol: state === 'ready' ? protocol : null };
  });
}

/** Pure release selection. Only authenticated, catalog-recognized device reports may enroll. */
export function selectDaemonRelease(catalog: ReleaseCatalog, installed: DaemonInstallation, devices: readonly ComputerClient[], requiredFeatures: readonly string[] = []): CoordinatedUpdateDecision {
  if (catalog.channel !== installed.channel) throw new Error('Update channel mismatch');
  if (!Number.isFinite(installed.rolloutBucket) || installed.rolloutBucket < 0 || installed.rolloutBucket >= 100)
    throw new Error('Invalid rollout bucket');
  const deviceStates = computerClientCompatibility(catalog, installed.version, devices);
  const globalBlock = !catalogDaemonSupported(catalog, installed.version);
  const required = globalBlock || deviceStates.some((device) => device.state === 'update_computer');
  const result = (action: CoordinatedUpdateDecision['action'], reason: CoordinatedUpdateDecision['reason'], target: DaemonRelease | null = null): CoordinatedUpdateDecision =>
    ({ action, reason, target, required, allowNewWork: !globalBlock, devices: deviceStates });
  if (!installed.managed) return result('unmanaged', 'unmanaged');
  if (!catalog.daemons.some((daemon) => daemon.artifact.version === installed.version)) return result('blocked', 'unknown_daemon');
  if (deviceStates.some((device) => device.state === 'unknown_release')) return result('blocked', 'unknown_client');
  const clients = devices.flatMap((device) => catalog.clients.filter((client) => client.id === device.releaseId && client.supported));
  let wanted = catalog.minimumVersion;
  for (const client of clients) if (compareDaemonVersions(client.recommendedDaemon, wanted) > 0) wanted = client.recommendedDaemon;
  const hasFeatures = (daemon: CompatibleDaemon) => requiredFeatures.every(feature => daemon.features.includes(feature));
  const capabilityMissing = !hasFeatures(catalog.daemons.find(daemon => daemon.artifact.version === installed.version)!);
  if (!required && !capabilityMissing && compareDaemonVersions(installed.version, wanted) >= 0)
    return result('none', clients.length ? 'current' : 'no_client_requirement');
  if (catalog.distributionPaused) return result('blocked', 'distribution_paused');
  // Old supported devices constrain every candidate, even while asleep/disconnected.
  const candidates = catalog.daemons.filter((daemon) =>
    compareDaemonVersions(daemon.artifact.version, installed.version) > 0 &&
    compareDaemonVersions(daemon.artifact.version, wanted) >= 0 &&
    hasFeatures(daemon) && catalogDaemonSupported(catalog, daemon.artifact.version) && clients.every((client) => supportsClient(daemon, client)))
    .sort((a, b) => compareDaemonVersions(a.artifact.version, b.artifact.version));
  if (!candidates.length) return result('blocked', capabilityMissing ? 'missing_capability' : 'compatibility_conflict');
  // Prefer the lowest tested release satisfying all requirements, never the newest by default.
  let blocked: CoordinatedUpdateDecision | undefined;
  for (const candidate of candidates) {
    const gate = decideDaemonUpdate({ schema: 1, channel: catalog.channel, sequence: catalog.sequence,
      issuedAt: catalog.issuedAt, expiresAt: catalog.expiresAt, minimumVersion: catalog.minimumVersion,
      withdrawnVersions: catalog.withdrawnVersions, release: candidate.artifact,
      rollout: required ? { ...catalog.rollout, percent: 100 } : catalog.rollout,
    }, installed, true);
    if (gate.action === 'stage') return result('stage', 'update', candidate.artifact);
    blocked ??= result(gate.action, gate.reason);
  }
  return blocked!;
}
