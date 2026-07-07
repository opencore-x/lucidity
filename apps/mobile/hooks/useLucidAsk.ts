import * as React from 'react';
import { AppState } from 'react-native';
import Constants from 'expo-constants';
import { useAuth } from '@clerk/clerk-expo';
import { useEnvStore, PROD_API_URL } from '@/stores/envStore';
import { LucidRoomClient, roomWsUrl, type RoomStatus, type AskCallbacks } from '@/lib/roomClient';
import { loadSessions, saveSessions } from '@/lib/sessionStore';

export interface AskMessage {
  id: string;
  role: 'user' | 'lucid';
  text: string;
  state?: 'streaming' | 'done' | 'error' | 'cancelled';
  /** The room request id backing a streaming turn, so the stop button can cancel it. */
  requestId?: string;
  /** Coding turns (M7): tools invoked, each anchored to the `text` offset at the
   *  moment it started, so the UI can interleave narration and tool calls in the
   *  order they actually happened (like the Claude Code CLI), plus the resulting
   *  diff/branch. */
  tools?: { name: string; afterChars: number }[];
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

const CHAT_SESSION = ''; // the general (no-repo) Chat session
const EMPTY: AskMessage[] = []; // stable ref for sessions with no transcript yet

// Strip transient turns from a persisted transcript on hydrate. Two kinds can't
// survive a reload and shouldn't be restored:
//  - a turn frozen mid-stream ('streaming') — no live socket backs it, so it would
//    spin the thinking animation forever and its stop button would cancel a request
//    the daemon finished long ago;
//  - a past error turn ('error') — a stale connection/timeout failure (e.g. an old
//    "Disconnected from Lucid.") that got saved into the message text; the live
//    connection toast owns that state now, so it's pure noise on relaunch.
// Both are dropped; done/cancelled turns (real history) are kept.
function healOrphanedTurns(sessions: Record<string, AskMessage[]>): Record<string, AskMessage[]> {
  const out: Record<string, AskMessage[]> = {};
  for (const [key, msgs] of Object.entries(sessions)) {
    out[key] = msgs.filter((m) => !(m.role === 'lucid' && (m.state === 'streaming' || m.state === 'error')));
  }
  return out;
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

  // One transcript per session, keyed by session id: '' = the general Chat, any
  // other key = a repo id (a coding session). Turns patch the session they were
  // started in, so a background session keeps streaming while you view another.
  const [sessions, setSessions] = React.useState<Record<string, AskMessage[]>>({});
  const [activeSession, setActiveSession] = React.useState<string | null>(null);
  // Read the live active session inside stream callbacks (they close over the session
  // a turn *began* in) to tell if a finished reply lands in a tab you're not viewing.
  const activeSessionRef = React.useRef(activeSession);
  activeSessionRef.current = activeSession;
  // Claude Code session id per session (captured from each turn's done event) — the
  // resume handle for continuity. Persisted and sent back on the next turn (Chat via
  // ask+resume, a repo session via code+resume) so the thread has memory.
  const [sessionIds, setSessionIds] = React.useState<Record<string, string>>({});
  // Sessions whose latest reply finished while you were looking at another tab —
  // drives the "needs attention" dot until you open the tab.
  const [needsAttention, setNeedsAttention] = React.useState<Set<string>>(() => new Set());
  // Gate the wheel-vs-chat decision until persisted sessions load, so a returning
  // user doesn't flash the wheel before their last session is restored.
  const [hydrated, setHydrated] = React.useState(false);
  const [status, setStatus] = React.useState<RoomStatus>('idle');
  const [closeCode, setCloseCode] = React.useState<number | null>(null);
  const [repos, setRepos] = React.useState<{ id: string }[]>([]);
  // Daemon presence pushed by the server: is the Mac's daemon connected, and its
  // name. `machine` sticks once learned (so we can name it even while reconnecting);
  // `daemonConnected` resets whenever our own socket isn't open (we can't know then).
  const [daemonConnected, setDaemonConnected] = React.useState(false);
  const [machine, setMachine] = React.useState<string | null>(null);
  const clientRef = React.useRef<LucidRoomClient | null>(null);
  const hydratedRef = React.useRef(false);

  // The room is transport infra, decoupled from the Dev/Prod REST switch: it always
  // dials the prod relay, where the Mac's daemon always lives — so chat works at home
  // (while developing against a local API) and away, with no room mismatch. The
  // developer-mode "room follows environment" override re-couples it for the rare
  // case of developing the relay code itself; both inputs are subscribed so toggling
  // either re-dials the socket live (no relaunch).
  const roomFollowsEnv = useEnvStore((s) => s.roomFollowsEnv);
  const apiEnvUrl = useEnvStore((s) => s.apiUrl());
  const url = React.useMemo(
    () => roomWsUrl(roomFollowsEnv ? resolveApiUrl() : PROD_API_URL),
    [roomFollowsEnv, apiEnvUrl],
  );

  React.useEffect(() => {
    const client = new LucidRoomClient({
      url,
      getToken: () => getTokenRef.current(),
      onStatus: (s) => {
        setStatus(s);
        if (s !== 'open') setDaemonConnected(false); // stale once our socket drops
      },
      onClose: setCloseCode,
      onPresence: (connected, m) => {
        setDaemonConnected(connected);
        if (m) setMachine(m); // remember the name across reconnects
      },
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

  // Load the daemon's allowlisted repos (for the picker) once the socket is open AND the
  // Mac's daemon is actually present in the room — re-fetching whenever it (re)joins. Gating
  // on presence (not just an open socket) fixes the empty-wheel race: the phone usually opens
  // its socket before the daemon has (re)connected, and a `repos` request sent then just
  // errors with no retry, leaving the picker blank until a manual reconnect/relaunch.
  React.useEffect(() => {
    if (status === 'open' && daemonConnected) clientRef.current?.listRepos(setRepos);
  }, [status, daemonConnected]);

  // Diagnostics accessors for the dev transparency panel — stable identities that read
  // the live client on demand (the panel polls; we never re-render the screen per event).
  const getSnapshot = React.useCallback(() => clientRef.current?.snapshot() ?? null, []);
  const getDiagLog = React.useCallback(() => clientRef.current?.getDiagLog() ?? [], []);

  // Hydrate persisted sessions once on mount…
  React.useEffect(() => {
    let alive = true;
    void loadSessions().then((data) => {
      if (alive && data) {
        setSessions(healOrphanedTurns(data.sessions));
        setSessionIds(data.sessionIds);
        setActiveSession(data.activeSession ?? null);
      }
      hydratedRef.current = true;
      if (alive) setHydrated(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  // …then persist (debounced) on any change, once hydration is done.
  React.useEffect(() => {
    if (!hydratedRef.current) return;
    const t = setTimeout(() => void saveSessions({ sessions, sessionIds, activeSession }), 600);
    return () => clearTimeout(t);
  }, [sessions, sessionIds, activeSession]);

  const messages = activeSession != null ? sessions[activeSession] ?? EMPTY : EMPTY;
  const sending = messages.some((m) => m.role === 'lucid' && m.state === 'streaming');

  // Opening a tab marks it seen — clear its attention dot.
  React.useEffect(() => {
    if (activeSession == null) return;
    setNeedsAttention((prev) => {
      if (!prev.has(activeSession)) return prev;
      const next = new Set(prev);
      next.delete(activeSession);
      return next;
    });
  }, [activeSession]);

  // Tabs to show: any session with history, plus the active one. No forced Chat tab,
  // so closing everything leaves the list empty → the repo wheel takes over.
  const openSessions = React.useMemo(() => {
    const keys = new Set<string>();
    for (const [key, msgs] of Object.entries(sessions)) if (msgs.length) keys.add(key);
    if (activeSession !== null) keys.add(activeSession);
    return Array.from(keys);
  }, [sessions, activeSession]);

  // Append a user turn + a streaming Lucid turn to `session`'s transcript, then pipe
  // the invoked stream into THAT session (captured session + lucidId), so a turn
  // finishes in the session it began in even if you've switched away.
  const runTurn = React.useCallback(
    (session: string, userLabel: string, invoke: (cb: AskCallbacks) => string) => {
      const userId = `u-${Date.now()}`;
      const lucidId = `l-${Date.now()}`;
      setSessions((prev) => ({
        ...prev,
        [session]: [
          ...(prev[session] ?? []),
          { id: userId, role: 'user', text: userLabel },
          { id: lucidId, role: 'lucid', text: '', state: 'streaming' },
        ],
      }));
      setCloseCode(null);

      const patch = (fn: (m: AskMessage) => AskMessage) =>
        setSessions((prev) => ({
          ...prev,
          [session]: (prev[session] ?? []).map((m) => (m.id === lucidId ? fn(m) : m)),
        }));

      // A message can bounce back from 'error' if the client had given up (timeout /
      // disconnect) but the daemon was actually still working and a real event shows
      // up after a reconnect (see LucidRoomClient's lost/recover bookkeeping). In that
      // case `text`/`tools` hold the stale "didn't respond" placeholder, not real
      // content — drop them instead of appending onto them.
      const recovered = (m: AskMessage): AskMessage => (m.state === 'error' ? { ...m, text: '', tools: [] } : m);

      const requestId = invoke({
        onDelta: (t) => patch((m) => {
          const r = recovered(m);
          return { ...r, text: r.text + t, state: 'streaming' };
        }),
        onToolCall: (name, phase) => {
          if (phase === 'start')
            patch((m) => {
              const r = recovered(m);
              return { ...r, tools: [...(r.tools ?? []), { name, afterChars: r.text.length }], state: 'streaming' };
            });
        },
        onCodeResult: (diff, branch) => patch((m) => ({ ...recovered(m), diff, branch, state: 'streaming' })),
        onDone: (full, meta) => {
          patch((m) => {
            const r = recovered(m);
            return { ...r, text: full || r.text, state: 'done' };
          });
          if (meta.sessionId) setSessionIds((prev) => ({ ...prev, [session]: meta.sessionId as string }));
          // Reply landed in a tab you're not viewing → flag it for attention.
          if (session !== activeSessionRef.current) {
            setNeedsAttention((prev) => {
              if (prev.has(session)) return prev;
              const next = new Set(prev);
              next.add(session);
              return next;
            });
          }
        },
        onCancelled: () => patch((m) => ({ ...recovered(m), state: 'cancelled' })),
        onError: (msg) => patch((m) => ({ ...m, text: m.text || msg, state: 'error' })),
      });
      patch((m) => ({ ...m, requestId }));
    },
    [],
  );

  // Submit into the active session: a repo session codes in that repo; Chat asks —
  // resuming Chat's prior Claude session so the thread has memory (continuity).
  const submit = React.useCallback(
    (prompt: string) => {
      const client = clientRef.current;
      const p = prompt.trim();
      if (!client || !p || activeSession == null) return;
      if (activeSession)
        runTurn(activeSession, p, (cb) => client.code(activeSession, p, cb, sessionIds[activeSession]));
      else runTurn(CHAT_SESSION, p, (cb) => client.ask(p, cb, sessionIds[CHAT_SESSION]));
    },
    [activeSession, runTurn, sessionIds],
  );

  const briefing = React.useCallback(() => {
    const client = clientRef.current;
    if (!client) return;
    runTurn(activeSession ?? CHAT_SESSION, '📋 Briefing', (cb) => client.briefing(cb));
  }, [activeSession, runTurn]);

  const reconnect = React.useCallback(() => {
    setCloseCode(null);
    clientRef.current?.reconnect();
  }, []);

  // Stop the active session's in-flight turn (composer's stop button).
  const stop = React.useCallback(
    (session: string) => {
      const client = clientRef.current;
      const streaming = (sessions[session] ?? []).find((m) => m.role === 'lucid' && m.state === 'streaming');
      if (client && streaming?.requestId) client.cancel(streaming.requestId);
    },
    [sessions],
  );

  // Close a session tab: drop its transcript + resume handle. If it was the active
  // tab, fall back to another open session (one with history); if none remain, go to
  // null so the repo wheel takes over. The in-flight turn, if any, finishes on the
  // Mac untouched — we only stop showing it.
  const closeSession = React.useCallback((key: string) => {
    setActiveSession((cur) => {
      if (cur !== key) return cur;
      const next = Object.entries(sessions).find(([k, m]) => k !== key && m.length);
      return next ? next[0] : null;
    });
    setSessions((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setSessionIds((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setNeedsAttention((prev) => {
      if (!prev.has(key)) return prev;
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  }, [sessions]);

  // Clone a repo from a git URL (#78). Streams progress to `onProgress`; on success
  // refreshes the picker, opens the new repo session, and calls `onDone(repoId)`.
  const cloneRepo = React.useCallback(
    (url: string, handlers: { onProgress: (t: string) => void; onDone: (repoId: string) => void; onError: (m: string) => void }) => {
      const client = clientRef.current;
      if (!client) return;
      client.clone(url, {
        onDelta: handlers.onProgress,
        onCloneResult: (repoId) => {
          client.listRepos(setRepos); // new repo now discoverable
          setActiveSession(repoId); // open it as a tab
          handlers.onDone(repoId);
        },
        onDone: () => {},
        onError: handlers.onError,
      });
    },
    [],
  );

  return {
    messages,
    status,
    sending,
    closeCode,
    daemonConnected,
    machine,
    repos,
    activeSession,
    setActiveSession,
    openSessions,
    needsAttention,
    hydrated,
    submit,
    briefing,
    reconnect,
    stop,
    closeSession,
    cloneRepo,
    getSnapshot,
    getDiagLog,
  };
}
