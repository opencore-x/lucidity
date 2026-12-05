import type {
  AgentModelOption,
  WorkspaceModelPreferences,
} from '@lucidity/shared';
import { composerModelPreferences, effortForModel } from '@/lib/agentModels';
import { useModelSheetStore } from '@/stores/modelSheetStore';
import {
  useDaemonConfigStore,
  roleModel,
  roleEffort,
} from '@/stores/daemonConfigStore';
import { useComputerAvailability } from '@/stores/computerStore';
import { useWorkspaceModelSettings } from './useWorkspaceModelSettings';
import { useAgentModels } from './useAgentModels';

/** The sheet and both composer platforms use the same conversation-scoped query. */
export function useModelSheetSettings() {
  const { role, target, isPresented } = useModelSheetStore();
  const global = useDaemonConfigStore();
  const scope = useWorkspaceModelSettings(
    target?.context,
    target?.provider,
    isPresented,
  );
  const globalWritable = useComputerAvailability('setConfig');
  const inherited = composerModelPreferences(
    global.config,
    role,
    target?.provider,
    target?.resume,
  );
  const selected = scope.preferences ?? inherited;
  const provider = target
    ? target.provider
    : (global.config?.[`${role}Provider`] ?? 'claude');
  const catalog = useAgentModels(provider, isPresented, target?.context, target?.resume);
  const model = target
    ? selected.model
    : global.config
      ? roleModel(global.config, role)
      : 'default';
  const effort = target
    ? selected.effort
    : global.config
      ? roleEffort(global.config, role)
      : 'auto';
  const save = (
    nextModel: string,
    nextEffort: WorkspaceModelPreferences['effort'],
  ) => scope.save({ provider, model: nextModel, effort: nextEffort });
  return {
    scoped: !!target,
    ready: target
      ? scope.ready && (!!scope.preferences || !!global.config)
      : !!global.config,
    saving: target ? scope.saving : global.saving,
    writable: target ? scope.availability : globalWritable,
    error: target ? scope.error : undefined,
    refresh: scope.refresh,
    provider,
    catalog,
    model,
    effort,
    setModel: (_role: typeof role, value: string, option?: AgentModelOption) =>
      target
        ? save(
            value,
            effortForModel(
              option,
              effort as WorkspaceModelPreferences['effort'],
            ),
          )
        : global.setModel(role, value, option),
    setEffort: (
      _role: typeof role,
      value: WorkspaceModelPreferences['effort'],
    ) => (target ? save(model, value) : global.setEffort(role, value)),
    setProvider: (_role: typeof role, value: 'claude' | 'codex') => {
      if (!target) global.setProvider(role, value);
    },
  };
}
