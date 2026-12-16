import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShellCommandSchema, type ShellCommand, type WorkspaceIOOperation } from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import { getSharedRoomClient } from '@/lib/roomClient';
import { runShellCommand, shellWorkspaceIO, type ShellTarget } from '@/lib/shellCommands';
import { useComputerStore } from '@/stores/computerStore';

const supportsShell = (features?: readonly string[]) =>
  !!features && ['workspace-io', 'shell-commands', 'shell-receipts'].every(feature => features.includes(feature));

export function useShellCommands(input: {
  target?: ShellTarget;
  enabled: boolean;
  writable: boolean;
  label: string;
}) {
  const { target, enabled, writable, label } = input;
  const account = useComputerStore(s => s.account);
  const computer = useComputerStore(s => s.presence?.computer?.id);
  const online = useComputerStore(s => s.status === 'open' && !!s.presence?.daemonConnected);
  const supported = useComputerStore(s => supportsShell(s.presence?.runtime?.features));
  const readOnly = useComputerStore(s => s.presence?.readOnly !== false);
  const queryClient = useQueryClient();
  const queryKey = ['shell-commands', account, computer, target?.repoId, target?.workerId, target?.revision];
  const key = JSON.stringify(queryKey);
  const current = React.useRef<string | undefined>(undefined);
  const canWrite = React.useRef(false);
  const writes = React.useRef(new Set<string>());
  const stopping = React.useRef(new Set<string>());
  const [stopId, setStopId] = React.useState<string>();
  const [pending, setPending] = React.useState<Record<string, { id: string; command: string }>>({});
  const [uncertain, setUncertain] = React.useState<Record<string, { id: string; command: string }>>({});
  const [unconfirmedStop, setUnconfirmedStop] = React.useState<{ key: string; id: string }>();
  React.useLayoutEffect(() => {
    current.current = enabled ? key : undefined;
    canWrite.current = writable;
    return () => { current.current = undefined; canWrite.current = false; };
  }, [enabled, key, writable]);

  function connection() {
    const client = getSharedRoomClient();
    const presence = client?.getComputerPresence();
    return client && account && useComputerStore.getState().account === account &&
      computer && presence?.computer?.id === computer && supportsShell(presence.runtime?.features) &&
      client.availability('workspace-io', undefined, true).canSend ? client : null;
  }

  function io(operation: WorkspaceIOOperation) {
    const client = connection();
    if (!client || !target) throw new Error('Reconnect to this workspace on your computer.');
    if ((operation.action === 'shellStart' || operation.action === 'shellStop') && client.getComputerPresence()?.readOnly !== false)
      throw new Error('Use Lucidity on this device before controlling shell commands.');
    return client.workspaceIO(shellWorkspaceIO(target, operation));
  }

  const results = useQuery({
    queryKey,
    enabled: enabled && !!target && !!account && !!computer && supported && online,
    queryFn: async () => ShellCommandSchema.array().parse(await io({ action: 'shellList' })),
    retry: false,
    refetchInterval: query => query.state.data?.some(command => ['running', 'stopping'].includes(command.state)) ? 1_000 : 8_000,
  });
  const records = results.data ?? [];
  const awaiting = pending[key];
  const unconfirmed = uncertain[key];
  const unresolved = unconfirmed && !records.some(record => record.id === unconfirmed.id && record.command === unconfirmed.command)
    ? unconfirmed : undefined;

  async function run(command: string, clearDraft: () => boolean) {
    if (!target || !writable) throw new Error('Wait until this workspace is ready. Your draft is kept.');
    if (!supported) throw new Error('Update Lucidity on your computer to run shell commands. Your draft is kept.');
    if (unresolved) throw new Error('Check the previous command on your computer and dismiss its notice before running another.');
    const client = connection();
    if (!client || current.current !== key) throw new Error('Connect to your computer to run this command. Your draft is kept.');
    const control = client.getComputerPresence();
    if (control?.readOnly !== false)
      throw new Error('Use Lucidity on this device before running a command. Your draft is kept.');
    if (writes.current.has(key) || records.some(record => ['running', 'stopping'].includes(record.state)))
      throw new Error('Wait for the current shell command to finish or stop it first.');
    const attempt = { id: uuidv7(), command, expectedRevision: target.revision };
    writes.current.add(key);
    try {
      const record = await runShellCommand(io, attempt, () => {
        const latestControl = client.getComputerPresence();
        if (current.current !== key || !canWrite.current || connection() !== client ||
          latestControl?.readOnly !== false || latestControl.controlRevision !== control.controlRevision || !clearDraft())
          throw new Error('The workspace or draft changed. Review it before running the command.');
        setPending(previous => ({ ...previous, [key]: attempt }));
      });
      if (record) {
        await queryClient.cancelQueries({ queryKey, exact: true });
        queryClient.setQueryData<ShellCommand[]>(queryKey, previous => [...(previous ?? []).filter(item => item.id !== record.id), record]);
      } else {
        setUncertain(previous => ({ ...previous, [key]: attempt }));
      }
    } finally {
      writes.current.delete(key);
      setPending(previous => {
        if (!previous[key]) return previous;
        const next = { ...previous };
        delete next[key];
        return next;
      });
      void queryClient.invalidateQueries({ queryKey, exact: true });
    }
  }

  async function stop(record: ShellCommand) {
    if (current.current !== key || stopping.current.has(record.id)) return;
    stopping.current.add(record.id);
    setStopId(record.id);
    setUnconfirmedStop(undefined);
    try {
      await io({ action: 'shellStop', id: record.id });
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData<ShellCommand[]>(queryKey, previous => previous?.map(item =>
        item.id === record.id && item.state === 'running' ? { ...item, state: 'stopping' } : item));
    } catch {
      setUnconfirmedStop({ key, id: record.id });
    } finally {
      stopping.current.delete(record.id);
      setStopId(previous => previous === record.id ? undefined : previous);
      void queryClient.invalidateQueries({ queryKey, exact: true });
    }
  }

  const stopUncertain = unconfirmedStop?.key === key &&
    records.some(record => record.id === unconfirmedStop.id && record.state === 'running');
  return {
    label, records, unresolved,
    pending: awaiting && !records.some(record => record.id === awaiting.id) ? awaiting : undefined,
    ...(enabled && online && supported && readOnly ? {
      useHere: () => { if (current.current === key) connection()?.useHere(); },
    } : {}),
    run,
    stop: target && enabled && online && supported && !readOnly ? stop : undefined,
    stopId,
    notice: stopUncertain ? 'Stop could not be confirmed. Check the command status before trying again.'
      : results.isError && records.length ? 'Could not refresh shell output. Check your computer connection.' : undefined,
    dismissUncertain: () => setUncertain(previous => {
      const next = { ...previous };
      delete next[key];
      return next;
    }),
  };
}

export type ShellCommandsView = ReturnType<typeof useShellCommands>;
