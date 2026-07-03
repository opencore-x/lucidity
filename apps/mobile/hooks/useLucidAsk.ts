import * as React from 'react';
import { AppState } from 'react-native';
import Constants from 'expo-constants';
import { useAuth } from '@clerk/clerk-expo';
import { useEnvStore } from '@/stores/envStore';
import { LucidRoomClient, roomWsUrl, type RoomStatus, type AskCallbacks } from '@/lib/roomClient';

export interface AskMessage {
  id: string;
  role: 'user' | 'lucid';
  text: string;
  state?: 'streaming' | 'done' | 'error';
  /** Coding turns (M7): tools invoked, in order, + the resulting diff/branch. */
  tools?: string[];
  diff?: string;
  branch?: string;
}

/** Resolve the REST API base the same way api/client.ts does (env toggle → build config → default). */
function resolveApiUrl(): string {
  return (
    useEnvStore.getState().apiUrl() ||
    (Constants.expoConfig?.extra?.apiUrl as string | undefined) ||
    'http://localhost:3001'
  );
}

/**
 * Drives the "Ask Lucid" screen: holds one {@link LucidRoomClient}, a transcript
 * of user/lucid turns, and the socket status. Each `send` appends the user turn
 * plus a streaming Lucid turn that fills in from delta events.
 */
export function useLucidAsk() {
  const { getToken } = useAuth();
  const getTokenRef = React.useRef(getToken);
  getTokenRef.current = getToken;

  const [messages, setMessages] = React.useState<AskMessage[]>([]);
  const [status, setStatus] = React.useState<RoomStatus>('idle');
  const [closeCode, setCloseCode] = React.useState<number | null>(null);
  const [repos, setRepos] = React.useState<{ id: string }[]>([]);
  const clientRef = React.useRef<LucidRoomClient | null>(null);

  const url = React.useMemo(() => roomWsUrl(resolveApiUrl()), []);

  React.useEffect(() => {
    const client = new LucidRoomClient({
      url,
      getToken: () => getTokenRef.current(),
      onStatus: setStatus,
      onClose: setCloseCode,
    });
    clientRef.current = client;
    void client.connect();
    return () => client.close();
  }, [url]);

  // Re-dial when the app returns to the foreground (the #1 real drop: backgrounded
  // long enough that the socket went stale). Auto-reconnect handles the rest.
  React.useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      const client = clientRef.current;
      if (state === 'active' && client && client.getStatus() !== 'open') client.reconnect();
    });
    return () => sub.remove();
  }, []);

  // Load the daemon's allowlisted repos (for the picker) whenever the socket opens.
  React.useEffect(() => {
    if (status === 'open') clientRef.current?.listRepos(setRepos);
  }, [status]);

  const sending = messages.some((m) => m.role === 'lucid' && m.state === 'streaming');

  // Append a user turn + a streaming Lucid turn, and pipe the invoked stream into it.
  const runTurn = React.useCallback((userLabel: string, invoke: (cb: AskCallbacks) => void) => {
    const userId = `u-${Date.now()}`;
    const lucidId = `l-${Date.now()}`;
    setMessages((prev) => [
      ...prev,
      { id: userId, role: 'user', text: userLabel },
      { id: lucidId, role: 'lucid', text: '', state: 'streaming' },
    ]);
    setCloseCode(null);

    const patch = (fn: (m: AskMessage) => AskMessage) =>
      setMessages((prev) => prev.map((m) => (m.id === lucidId ? fn(m) : m)));

    invoke({
      onDelta: (t) => patch((m) => ({ ...m, text: m.text + t })),
      onToolCall: (name, phase) => {
        if (phase === 'start') patch((m) => ({ ...m, tools: [...(m.tools ?? []), name] }));
      },
      onCodeResult: (diff, branch) => patch((m) => ({ ...m, diff, branch })),
      onDone: (full) => patch((m) => ({ ...m, text: full || m.text, state: 'done' })),
      onError: (msg) => patch((m) => ({ ...m, text: m.text || msg, state: 'error' })),
    });
  }, []);

  const send = React.useCallback(
    (prompt: string) => {
      const client = clientRef.current;
      const trimmed = prompt.trim();
      if (!client || !trimmed) return;
      runTurn(trimmed, (cb) => client.ask(trimmed, cb));
    },
    [runTurn],
  );

  const briefing = React.useCallback(() => {
    const client = clientRef.current;
    if (!client) return;
    runTurn('📋 Today’s briefing', (cb) => client.briefing(cb));
  }, [runTurn]);

  const code = React.useCallback(
    (repoId: string, prompt: string) => {
      const client = clientRef.current;
      const p = prompt.trim();
      if (!client || !p || !repoId) return;
      runTurn(`📁 ${repoId} · ${p}`, (cb) => client.code(repoId, p, cb));
    },
    [runTurn],
  );

  const reconnect = React.useCallback(() => {
    setCloseCode(null);
    clientRef.current?.reconnect();
  }, []);

  return { messages, status, sending, closeCode, repos, send, briefing, code, reconnect };
}
