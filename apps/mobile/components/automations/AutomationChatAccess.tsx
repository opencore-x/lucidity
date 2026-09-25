import * as React from 'react';
import { Alert } from 'react-native';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerAvailability } from '@/stores/computerStore';
import { useDaemonConfigStore } from '@/stores/daemonConfigStore';
import { Action, Copy, Panel } from './controls';

/** Whether Lucid chat may manage automations. Independent of task access; changing it restarts Lucid. */
export function useAutomationChatAccess() {
  const available = useComputerAvailability('setConfig');
  const config = useDaemonConfigStore((state) => state.config);
  const hydrate = useDaemonConfigStore((state) => state.hydrate);
  const [saving, setSaving] = React.useState(false);
  React.useEffect(() => {
    if (available.canSend) hydrate();
  }, [available.canSend, hydrate]);
  const enabled = config?.capabilities.automations ?? false;
  const toggle = () => {
    const client = getSharedRoomClient();
    if (!client) return;
    setSaving(true);
    client.setConfig(
      { capabilities: { automations: !enabled } },
      true,
      (config) => {
        useDaemonConfigStore.getState().applyServerConfig(config);
        setSaving(false);
      },
      (message) => {
        setSaving(false);
        Alert.alert('Could not change chat access', message);
      }
    );
  };
  return { enabled, saving, canChange: !!config && available.canSend && !saving, toggle };
}

export function AutomationChatAccess() {
  const { enabled, saving, canChange, toggle } = useAutomationChatAccess();
  return (
    <Panel>
      <Copy title>Create from chat</Copy>
      <Copy muted>
        {enabled
          ? 'Lucid chat can create and manage these automations.'
          : 'Allow Lucid chat to create and manage jobs when you ask. This is separate from task access.'}{' '}
        Changing this restarts Lucid on your computer.
      </Copy>
      <Action
        label={
          saving ? 'Saving…' : `${enabled ? 'Turn off' : 'Enable'} chat access & restart Lucid`
        }
        secondary
        disabled={!canChange}
        onPress={toggle}
      />
      <Copy muted>
        Coding clients connected to Lucidity can use the same jobs through its automation tools.
      </Copy>
    </Panel>
  );
}
