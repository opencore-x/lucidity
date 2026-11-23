import { assertPreparedBootstrap, BootstrapUpgradeSchema } from './bootstrapUpgrade.js';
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
