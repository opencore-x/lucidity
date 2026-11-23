import { assertPreparedBootstrap, BootstrapUpgradeSchema, bootstrapUpgradeOperations } from './bootstrapUpgrade.js';
import { windowsReplacementOperations } from './windowsReplacement.js';

/** Receipt-backed launch validation. Provisioning must still supply trusted
 * migration callbacks and stopped-process ownership; this does not activate a
 * helper or discover an installation. Both XML definitions must match the saved
 * migration receipt before their respective registration/launch can proceed. */
export function windowsBootstrapReplacement(options: Omit<Parameters<typeof windowsReplacementOperations>[0], 'assertPrepared'> & {
  migration: { request: unknown; receiptPath: string; service: Parameters<typeof assertPreparedBootstrap>[3] };
}, createTask?: Parameters<typeof windowsReplacementOperations>[1]) {
  const request = BootstrapUpgradeSchema.parse(options.migration.request);
  const { receiptPath } = options.migration;
  const service = { ...options.migration.service };
  const { previous, candidate } = options;
  return windowsReplacementOperations({ ...options, async assertPrepared(version) {
    const definition = await assertPreparedBootstrap(request, receiptPath, version, service);
    if (definition !== (version === 'previous' ? previous : candidate))
      throw Error('Windows registration differs from the prepared bootstrap receipt');
  } }, createTask);
}

/** Resumes a provisioned helper intent with concrete migration and rollback.
 * prepareBootstrapUpgrade must finish before the intent is created/drained.
 * Only OS identity and process-exit ownership are supplied by the provisioner;
 * callers cannot substitute migration callbacks or either saved definition. */
export async function windowsBootstrapMigration(options:
  Omit<Parameters<typeof windowsReplacementOperations>[0], 'assertPrepared' | 'replace' | 'restore' | 'previous' | 'candidate'> & {
    migration: { request: unknown; receiptPath: string; requestHash: string; service: Parameters<typeof bootstrapUpgradeOperations>[2] };
  }, createTask?: Parameters<typeof windowsReplacementOperations>[1]) {
  const { request, receiptPath, requestHash, service } = options.migration;
  const migration = await bootstrapUpgradeOperations(request, receiptPath, service, requestHash);
  return windowsReplacementOperations({ ...options, ...migration }, createTask);
}
