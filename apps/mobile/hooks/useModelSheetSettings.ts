import type {
  AgentModelOption,
  Availability,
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

function modelConnectionNotice(status: Availability): string {
  switch (status.state) {
    case 'offline': return `${status.title}. Reconnect it to change models.`;
    case 'network': return 'No connection. Go online to load model settings.';
    case 'never_paired': return 'Connect a computer to load model settings.';
    case 'checking': return 'Checking your computer connection…';
    case 'other_device': return 'Another device is in control. Choose “Use on this device” to change model settings.';
    default: return `${status.title}. ${status.detail}`;
  }
}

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
  const writable = target ? scope.availability : globalWritable;
  const blocked = !writable.canSend ? writable : !catalog.availability.canSend ? catalog.availability : undefined;
  const notice = blocked ? modelConnectionNotice(blocked) : undefined;
  const error = target && !notice ? scope.error : undefined;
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
    writable,
    notice,
    error,
    refresh: () => {
      scope.refresh();
      if (catalog.error && !catalog.refreshing) catalog.refresh();
    },
    provider,
    catalog: { ...catalog, error: notice || error ? undefined : catalog.error },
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
