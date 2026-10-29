import * as React from 'react';
import { Alert } from 'react-native';
import type { CodingProgress } from '@lucidity/shared';
import { getSharedRoomClient } from '@/lib/roomClient';

export const progressTitles: Record<CodingProgress['state'], string> = {
  checking: 'Checking progress', working: 'Working', needs_input: 'Needs your input', uncertain: 'Progress uncertain',
};
export interface ProgressNoticeProps {
  progress: CodingProgress;
  requestId: string;
  active: boolean;
  readOnly?: boolean;
  dark: boolean;
}

export function useProgressActions(requestId: string) {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState<string>();
  const busy = React.useRef(false);
  const check = async () => {
    if (busy.current) return;
    busy.current = true;
    setPending(true); setError(undefined);
    try {
      const client = getSharedRoomClient();
      if (!client) throw new Error('Reconnect to your computer to check progress.');
      await client.checkProgress(requestId);
    } catch (e) { setError(e instanceof Error ? e.message : 'Progress could not be checked.'); }
    finally { busy.current = false; setPending(false); }
  };
  const stop = () => Alert.alert('Stop this coding turn?', 'Work already completed will be kept. The agent will stop when your computer receives this request.', [
    { text: 'Keep running', style: 'cancel' },
    { text: 'Stop', style: 'destructive', onPress: () => {
      const client = getSharedRoomClient();
      if (!client?.availability('cancel').canSend || !client.hasSubscription(requestId)) {
        setError('Reconnect and refresh this conversation before stopping it.');
        return;
      }
      client.cancel(requestId);
    } },
  ]);
  return { pending, error, check, stop };
}
