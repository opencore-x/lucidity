import { DaemonConfigPatchSchema, type DaemonConfigPatch, type DaemonConfigView } from '@lucidity/shared';

export const restartFields = ['briefingTime', 'weeklyReview', 'weeklyReviewDay', 'weeklyReviewTime', 'delivery', 'machineName', 'timezone', 'agentMode'] as const;
export type RestartDraft = Pick<DaemonConfigView, typeof restartFields[number]> & { tasks: boolean; memory: boolean; automations: boolean };
export function draftFrom(config: DaemonConfigView): RestartDraft {
  return { ...Object.fromEntries(restartFields.map(key => [key, config[key]])),
    tasks: config.capabilities.tasks, memory: config.capabilities.memory, automations: config.capabilities.automations ?? false } as RestartDraft;
}
export function restartPatch(base: DaemonConfigView, draft: RestartDraft): DaemonConfigPatch {
  const patch = Object.fromEntries(restartFields.filter(key => draft[key] !== base[key]).map(key => [key, draft[key]])) as DaemonConfigPatch;
  const capabilities: NonNullable<DaemonConfigPatch['capabilities']> = {};
  for (const key of ['tasks', 'memory', 'automations'] as const) if (draft[key] !== (base.capabilities[key] ?? false)) capabilities[key] = draft[key];
  if (Object.keys(capabilities).length) patch.capabilities = capabilities;
  return patch;
}
export function validateRestartPatch(patch: DaemonConfigPatch): DaemonConfigPatch {
  const result = DaemonConfigPatchSchema.safeParse(patch);
  if (!result.success) throw Error(result.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('. '));
  if (patch.machineName !== undefined && !patch.machineName.trim()) throw Error('Enter a computer name.');
  if (patch.timezone !== undefined) {
    try { new Intl.DateTimeFormat('en', { timeZone: patch.timezone }); }
    catch { throw Error('Enter a valid timezone, such as Asia/Kolkata.'); }
  }
  return result.data;
}
