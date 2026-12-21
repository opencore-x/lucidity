import { DaemonConfigPatchSchema, type DaemonConfigPatch, type DaemonConfigView } from '@lucidity/shared';
import { sameJsonValue } from './snapshotContent';

export const restartFields = ['briefingTime', 'weeklyReview', 'weeklyReviewDay', 'weeklyReviewTime', 'delivery', 'machineName', 'timezone', 'agentMode'] as const;
export type RestartDraft = Pick<DaemonConfigView, typeof restartFields[number]> & { tasks: boolean; memory: boolean };
export function draftFrom(config: DaemonConfigView): RestartDraft {
  return { ...Object.fromEntries(restartFields.map(key => [key, config[key]])),
    tasks: config.capabilities.tasks, memory: config.capabilities.memory } as RestartDraft;
}
export function restartPatch(base: DaemonConfigView, draft: RestartDraft): DaemonConfigPatch {
  const patch = Object.fromEntries(restartFields.filter(key => draft[key] !== base[key]).map(key => [key, draft[key]])) as DaemonConfigPatch;
  const capabilities: NonNullable<DaemonConfigPatch['capabilities']> = {};
  for (const key of ['tasks', 'memory'] as const) if (draft[key] !== (base.capabilities[key] ?? false)) capabilities[key] = draft[key];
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

export function containsSettingsPatch(config: DaemonConfigView, patch: DaemonConfigPatch): boolean {
  return (Object.keys(patch) as (keyof DaemonConfigPatch)[]).every(field => field === 'capabilities'
    ? Object.entries(patch.capabilities ?? {}).every(([capability, value]) =>
      (config.capabilities[capability as keyof DaemonConfigView['capabilities']] ?? false) === value)
    : sameJsonValue(config[field], patch[field]));
}
