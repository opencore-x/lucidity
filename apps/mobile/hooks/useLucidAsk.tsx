import { observeTurn } from '@/lib/observedTurn';
import { useComputerStore, useComputerAvailability } from '@/stores/computerStore';
import { useComputerDraftStore, restoreRejectedDraft } from '@/stores/computerDraftStore';
import * as React from 'react';
import { Alert, AppState } from 'react-native';
import Constants from 'expo-constants';
import { useAuth } from '@clerk/clerk-expo';
import type { WorkspaceMode } from '@lucidity/shared';
import { sessionProvider, withSpokenReplyNudge } from '@lucidity/shared';
import { useEnvStore, PROD_API_URL } from '@/stores/envStore';
import {
  LucidRoomClient,
  roomWsUrl,
  setSharedRoomClient,
  type RoomStatus,
  type DeviceYield,
  type AskCallbacks,
  type RepoRow,
  type PrsResult,
} from '@/lib/roomClient';
import { getDeviceId } from '@/lib/deviceId';
import { loadSessions, saveSessions } from '@/lib/sessionStore';
import { fileFlightRecorderStore } from '@/lib/flightRecorderStore';
import { useDaemonConfigStore } from '@/stores/daemonConfigStore';
import { useAttentionStore } from '@/stores/attentionStore';
import { useChatEventSink, useTypingExpiry } from '@/hooks/useConversations';
import type { ComposerImage } from '@/lib/imageAttachments';

export interface AskMessage {
  observed?: boolean;
  approvals?: {
    id: string;
    requestId: string;
    toolName: string;
    toolInput?: Record<string, unknown>;
    cwd?: string;
  }[];
  id: string;
  /** 'notice' is a transcript marker rather than a turn: no request, no state, nothing sent to
   *  the daemon. Every streaming and recovery path filters on `role === 'lucid'`, so a notice is
   *  inert to all of them, and only the two render sites (the bubble list and the Markdown
   *  export) need to know it exists. */
  role: 'user' | 'lucid' | 'notice';
  text: string;
  /** User turns only: local file uris of the photos attached to this message, echoed as
   *  thumbnails in the sent bubble. Only the (downscaled) uri is kept — the base64 vision
   *  payload is sent once and not retained. */
  images?: { uri: string }[];
  // 'interrupted' = a drop/timeout cut the turn off but it's still recoverable (the client
  //   is reconnecting; the daemon may replay it) → the UI keeps the partial reply and shows
  //   a reconnecting spinner, never a red failure.
  // 'incomplete' = the recovery window elapsed with no reply → a settled, cut-off answer.
  // 'queued' = typed while an earlier turn was still running, and NOT yet on the wire (#317).
  //   Deliberately not a kind of in-flight: it has no `requestId`, nothing is streaming it, and
  //   the recovery paths (`healOrphanedTurns`, `syncInflightTurns`) must skip it or they'll try
  //   to pull a turn the daemon has never heard of.
  state?: 'queued' | 'streaming' | 'done' | 'error' | 'cancelled' | 'interrupted' | 'incomplete';
  /** A reason/hint attached to a non-normal end state: the daemon's error text, or the
   *  disconnect/timeout hint. Kept separate from `text` (the real partial reply) so an
   *  error message never clobbers the content Lucid did stream. */
  note?: string;
  /** The room request id backing a streaming turn, so the stop button can cancel it. */
  requestId?: string;
  /** Highest daemon-authored `seq` whose content is already committed to this turn's
   *  text/tools/diff. Persisted (it rides inside the message) and stamped in lockstep with
   *  the content it counts, so a relaunch pull resumes from the right offset instead of
   *  re-fetching from the start. Absent → treat as 0 (pull from the beginning, reset-rebuild). */
  lastSeq?: number;
  /** Coding turns (M7): tools invoked, each anchored to the `text` offset at the
   *  moment it started, so the UI can interleave narration and tool calls in the
   *  order they actually happened (like the Claude Code CLI), plus the resulting
   *  diff/branch. */
  tools?: { name: string; afterChars: number }[];
  diff?: string;
  branch?: string;
  /** Where the turn ran. Decides whether `diff` is committed on `branch` (worktree) or sitting
   *  uncommitted in the user's checkout (in-place, #128) — the bubble must not claim otherwise. */
  mode?: WorkspaceMode;
  /** The daemon couldn't resume the prior Claude session and answered from a fresh,
   *  memoryless one — so this reply has no memory of earlier turns. Surfaced as a small
   *  note on the bubble so a silent context reset (the #107 wipe) is never invisible. */
  freshStart?: boolean;
  /** In-place only: the Mac's checkout had drifted off the branch the composer showed, so this
   *  turn ran on `branch` instead of `movedFrom`. Surfaced as a quiet note on the bubble — the
   *  daemon no longer refuses the turn (nothing is committed in-place), it just says it moved. */
  movedFrom?: string;
  /** Coding turns only: the full live narration the agent streamed WHILE working, captured the
   *  instant the short summary replaces it in `text` at settle. Retained so the bubble can offer a
   *  hidden-by-default "Show working" disclosure — the transcript stays clean, the log survives. */
  log?: string;
  /** Set on a settled cut-off/errored reply once the user has tapped Resend, so its Resend button
   *  retires instead of lingering to spawn duplicate turns on every tap. The failed bubble (and its
   *  status line) stays as history — only the retry affordance goes. */
  resent?: boolean;
}

const CHAT_SESSION = ''; // the general (no-repo) Chat session — the Lucid pod
// Sent to the model when a turn carries photos but no caption (the composer allows an
// image-only send). The wire schema requires a non-empty prompt, and Claude reads better
// with a nudge than with a lone image; the on-screen bubble still shows only the photos.
const IMAGE_ONLY_ASK_PROMPT = 'What do you make of this?';
const IMAGE_ONLY_CODE_PROMPT = 'Take a look at this screenshot.';

/** Split picked attachments into the wire payload (base64, sent once) and the local echo
 *  (uri only, kept on the user bubble). Returns undefineds when there are no images. */
function splitImages(images?: ComposerImage[]) {
  if (!images?.length) return { wire: undefined, echo: undefined };
  return {
    wire: images.map((i) => ({ mediaType: i.mediaType, dataBase64: i.dataBase64 })),
    echo: images.map((i) => ({ uri: i.uri })),
  };
}
const EMPTY: AskMessage[] = []; // stable ref for sessions with no transcript yet

// Message ids embed their start time (`u-<ts>` / `l-<ts>`) and several places parse it back out
// with Number() — so the shape has to stay a bare timestamp, no suffixes. Queuing makes same-
// millisecond ids genuinely reachable, because the next turn dispatches the instant the previous
// one settles rather than waiting on a human. A duplicate id would be worse than cosmetic:
// `makeCallbacks` patches by `m.id === lucidId`, so two turns sharing an id would receive each
// other's deltas. Clamping forward keeps ids unique AND parseable.
let lastStamp = 0;
function nextStamp(): number {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return lastStamp;
}

/** Sends a turn and returns its room request id. Takes `resume` as an argument rather than
 *  closing over it, so the handle is whatever the previous turn produced — not whatever was
 *  current when the user hit send. See `dispatchNext`. */
type TurnInvoke = (cb: AskCallbacks, ctx: { resume?: string }) => string;

/** A turn typed but not yet on the wire. `prompt` is kept for the queue UI (#317) — the
 *  transcript bubble has it too, but the strip shouldn't have to go looking. */
type QueuedTurn = { lucidId: string; prompt: string; invoke: TurnInvoke };
/** How long streamed tokens accumulate before one commit (~25 repaints/sec). */
const DELTA_FLUSH_MS = 40;

// Reconcile in-flight turns in a persisted transcript on hydrate. On a cold relaunch there
// is no live socket backing a turn, and the relay's replay buffer has likely expired, so a
// turn frozen mid-stream ('streaming') or interrupted ('interrupted') can't resume. Rather
// than discard the partial reply, SETTLE it as 'incomplete' (a cut-off answer) so what Lucid
// did say survives as history — dropping it only when it's empty (nothing to show, and a
// stop button that would cancel a long-finished request). An 'error' turn with no content is
// a stale failure → dropped; one that carried partial text is kept. done/cancelled are kept.
// A turn that was mid-flight when the app was killed can be RECOVERED on relaunch: the daemon
// write-ahead-logs every frame keyed by the request id and keeps it 24h, so if we kept the room
// requestId we can PULL the tail and finish the turn (see the recovery effect below). Past this
// age the log is surely pruned, so settle it instead of trying. Matches the daemon's turn-log
// retention (TURN_LOG_MAX_AGE_MS).
const RECOVER_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function healOrphanedTurns(
  sessions: Record<string, AskMessage[]>,
  now: number = Date.now()
): Record<string, AskMessage[]> {
  const out: Record<string, AskMessage[]> = {};
  for (const [key, msgs] of Object.entries(sessions)) {
    out[key] = msgs.flatMap((m) => {
      if (m.role !== 'lucid') return [m];
      const hasBody = !!m.text || !!(m.tools && m.tools.length);
      // A queued turn never reached the wire, and the closure that would have sent it died with
      // the process — so there's nothing to recover and nothing to pull. Settle it as a failure
      // that says so, rather than leaving a bubble that waits forever for a turn no one will run.
      // The prompt stays in the transcript above it, so Resend is the way to actually send it.
      if (m.state === 'queued') {
        return [{ ...m, state: 'incomplete' as const, note: 'Not sent — Lucidity restarted.' }];
      }
      if (m.state === 'streaming' || m.state === 'interrupted') {
        // Recoverable → hold it as 'interrupted' (keeping requestId + lastSeq + any partial
        // reply) so the post-hydrate effect can PULL its tail from the daemon's turn log and
        // finish it. `l-<ts>` ids carry the turn's start time, so an orphan whose log has surely
        // been pruned skips straight to the settled 'incomplete' (or is dropped when it never
        // streamed anything).
        const startedAt = Number(m.id.slice(2));
        const recoverable =
          !!m.requestId && Number.isFinite(startedAt) && now - startedAt < RECOVER_MAX_AGE_MS;
        if (recoverable) return [{ ...m, state: 'interrupted' as const, note: undefined }];
        return hasBody ? [{ ...m, state: 'incomplete' as const, requestId: undefined }] : [];
      }
      if (m.state === 'error' && !hasBody) return [];
      return [m];
    });
  }
  return out;
}

/**
 * Shared brain for the two Lucid surfaces — the Lucid pod (general chat, session '')
 * and the Code tab (repo coding, session = repo id). Holds one {@link LucidRoomClient},
 * one transcript-per-session map, and the socket status. Lives behind {@link LucidProvider}
 * so both tab screens share a single connection instead of each opening their own.
 *
 * Each `ask`/`code` appends the user turn plus a streaming Lucid turn that fills in
 * from delta events into the session it began in — so a background coding session keeps
 * streaming while you're on another tab.
 */
function useLucidAskState() {
  const { getToken, userId: accountId } = useAuth();
  const canReadConfig = useComputerAvailability('getConfig').canSend;
  const canReadRepos = useComputerAvailability('repos').canSend;
  const getTokenRef = React.useRef(getToken);
  getTokenRef.current = getToken;

  // Chat frames (M4) land on this same socket but belong to the query cache and the
  // typing store, not to this hook's transcript state. Held in a ref so the client's
  // construction effect doesn't depend on the sink's identity — a changed dep there
  // would tear down and re-dial the socket.
  const chatSink = useChatEventSink();
  const chatSinkRef = React.useRef(chatSink);
  chatSinkRef.current = chatSink;
  // Age out typing indicators nobody re-pinged. Mounted here because this provider is
  // the one thing guaranteed to be alive whenever the socket is.
  useTypingExpiry();

  // One transcript per session, keyed by session id: '' = the general Chat (Lucid pod),
  // any other key = a repo id (a coding session). Turns patch the session they were
  // started in, so a background session keeps streaming while you view another.
  const [sessions, setSessions] = React.useState<Record<string, AskMessage[]>>({});
  // Live mirror for callbacks that must read the current transcript without re-subscribing
  // (resend reads the user prompt behind a settled turn).
  const sessionsRef = React.useRef(sessions);
  sessionsRef.current = sessions;
  // The Code tab's current repo (null = show the repo wheel). The Lucid pod is always
  // session '', so it needs no such pointer — this is purely the Code screen's view.
  const [activeRepo, setActiveRepo] = React.useState<string | null>(null);
  // Bumped on every explicit "focus this repo's chat" (openRepo) — a wheel pick, an accessory
  // jump, a fresh clone. The Code tab watches it to dismiss the repo wheel so an incoming jump
  // lands on the chat rather than leaving the picker up. A counter, not activeRepo, because a
  // jump can target the repo that's already active (its turn just finished).
  const [focusNonce, setFocusNonce] = React.useState(0);
  // The Code tab's open-tab strip: an ordered list of repo ids the user has opened,
  // independent of whether they've chatted in them yet — so you can stack several repos
  // as tabs before coding in any. Persisted so the strip survives a relaunch.
  const [openRepos, setOpenRepos] = React.useState<string[]>([]);
  const openReposRef = React.useRef(openRepos);
  openReposRef.current = openRepos;
  // The session the user is *currently looking at* (set by whichever screen is focused):
  // '' when the Lucid pod is up, a repo id when a coding session is open on the Code tab,
  // null otherwise (a non-Lucid tab, or the wheel). A reply that finishes for a session
  // you're not viewing raises its attention dot. Held as BOTH a ref (for onDone's
  // synchronous read) and reactive state (so the working accessory can pick focused-vs-
  // swarm mode: it represents the viewed session when that one streams, the swarm otherwise).
  const viewingRef = React.useRef<string | null>(null);
  const [viewing, setViewingState] = React.useState<string | null>(null);
  // Claude Code session id per session (captured from each turn's done event) — the
  // resume handle for continuity. Persisted and sent back on the next turn (Chat via
  // ask+resume, a repo session via code+resume) so the thread has memory.
  const [sessionIds, setSessionIds] = React.useState<Record<string, string>>({});
  // session → turns typed but not yet sent, in order. Held in a ref rather than state because
  // dispatch has to read and mutate it synchronously from inside stream callbacks.
  const queueRef = React.useRef<Record<string, QueuedTurn[]>>({});
  // Hold queue dispatch until a live correction is acknowledged, even if the turn ends first.
  const steeringRef = React.useRef(new Map<string, { lucidId: string; dispatchAfter: boolean }>());
  // session → the `lucidId` of the turn currently on the wire there. The lane lock.
  const runningRef = React.useRef<Record<string, string>>({});
  // `makeCallbacks` is defined above the queue machinery it has to notify, so the terminal
  // callbacks reach it through a ref rather than a direct call. Assigned once `settleTurn` exists.
  const settleTurnRef = React.useRef<
    (session: string, lucidId: string, continueQueue?: boolean) => void
  >(() => {});
  // Also read at DISPATCH time, not send time — see `dispatchNext`. `onDone` writes this ref
  // directly (not just the state) so the next queued turn sees the handle the turn just produced.
  const sessionIdsRef = React.useRef(sessionIds);
  sessionIdsRef.current = sessionIds;
  // Sessions whose latest reply finished while you were looking elsewhere — drives the
  // "needs attention" dot on the Code strip / wheel until you open the session.
  const [needsAttention, setNeedsAttention] = React.useState<Set<string>>(() => new Set());
  // Gate the wheel-vs-session decision until persisted sessions load, so a returning
  // user doesn't flash the wheel before their last coding session is restored.
  const [hydrated, setHydrated] = React.useState(false);
  const [status, setStatus] = React.useState<RoomStatus>('idle');
  const [closeCode, setCloseCode] = React.useState<number | null>(null);
  const [repos, setRepos] = React.useState<RepoRow[]>([]);
  // Open PRs per repo (Code tab chip + repo-wide list), fetched from the daemon on demand.
  const [prs, setPrs] = React.useState<Record<string, PrsResult>>({});
  // Where each repo's turns run (#121) — sticky per repo, persisted, phone-owned. A repo
  // absent here has never been given an explicit workspace and follows the global default
  // (`envStore.defaultWorkspaceMode`). Resolve through `modeFor`, never read directly.
  const [modes, setModes] = React.useState<Record<string, WorkspaceMode>>({});
  // The branch each repo's last turn ran on, straight from `code_result`. In-place, the Mac can
  // move off that branch between turns — and since #128 leaves the turn's work uncommitted, a
  // checkout would carry it along. Comparing this to the live branch is the only way the phone
  // can notice and say so before Lucid writes again.
  const [turnBranches, setTurnBranches] = React.useState<Record<string, string>>({});
  // Repos we've already warned about committing straight onto a trunk branch. Warn once,
  // then get out of the way — this is a trunk-based workflow, not a mistake per se.
  // Daemon presence pushed by the server: is the Mac's daemon connected, and its
  // name. `machine` sticks once learned (so we can name it even while reconnecting);
  // `daemonConnected` resets whenever our own socket isn't open (we can't know then).
  const [daemonConnected, setDaemonConnected] = React.useState(false);
  const [machine, setMachine] = React.useState<string | null>(null);
  // Parked because another device holds the room (#221). Not a failure and not something waiting
  // will fix — the UI offers "Use here" and the socket stays down until it's tapped.
  const [yielded, setYielded] = React.useState<DeviceYield | null>(null);
  const clientRef = React.useRef<LucidRoomClient | null>(null);
  const hydratedRef = React.useRef(false);
  // Live mirrors for the foreground listener (empty-deps effect, so it can't read reactive state
  // without going stale): the current daemon presence, and the latest `syncInflightTurns`.
  const daemonConnectedRef = React.useRef(daemonConnected);
  daemonConnectedRef.current = daemonConnected;
  const syncInflightTurnsRef = React.useRef<() => void>(() => {});

  // The room is transport infra, decoupled from the Dev/Prod REST switch: it always
  // dials the prod relay, where the Mac's daemon always lives — so chat works at home
  // (while developing against a local API) and away, with no room mismatch. The
  // developer-mode "room follows environment" override re-couples it for the rare
  // case of developing the relay code itself; both inputs are subscribed so toggling
  // either re-dials the socket live (no relaunch).

  // Settings lives outside LucidProvider, so the global default rides the env store rather
  // than this context — it's the one piece of coding state a non-Code screen has to write.
  const defaultWorkspaceMode = useEnvStore((s) => s.defaultWorkspaceMode);
  // Whether that store has finished reading SecureStore. Until it has, its value is the
  // code default, not the user's — see the pinning effect below.
  const [envHydrated, setEnvHydrated] = React.useState(() => useEnvStore.persist.hasHydrated());
  React.useEffect(() => useEnvStore.persist.onFinishHydration(() => setEnvHydrated(true)), []);
  // ALWAYS the prod relay, never the build's API host.
  //
  // I tried making this follow the build and it broke Lucid immediately — "Your computer
  // is offline" on a dev build. The Mac's daemon dials api.lucidity.my unconditionally, so
  // the room has to as well or the phone and the daemon sit in two different rooms and
  // never meet. This is transport infra, like the Clerk key, not part of the REST target.
  //
  // The cost is real and worth knowing: on a dev build REST points at the local API while
  // the socket points at prod, so server-pushed social frames (a live DM) are emitted by
  // the local API into a relay the phone isn't listening to. To exercise live chat, either
  // point the build's EXPO_PUBLIC_API_URL at prod or repoint the daemon at the local API —
  // both ends have to agree on one host.
  //
  // The device id is read from the keychain, so the URL is null for the first frame or two and
  // the client below waits rather than dialing without one — an anonymous socket falls back to
  // last-writer-wins on the relay, which is the two-device storm (#221) we're avoiding.
  const [deviceId, setDeviceId] = React.useState<string | null>(null);
  React.useEffect(() => {
    let alive = true;
    void getDeviceId().then((id) => {
      if (alive) setDeviceId(id);
    });
    return () => {
      alive = false;
    };
  }, []);
  const url = React.useMemo(
    () => (deviceId ? roomWsUrl(PROD_API_URL, deviceId) : null),
    [deviceId]
  );

  React.useEffect(() => {
    if (!accountId) return;
    void useComputerStore.getState().activate(accountId);
    void useComputerDraftStore.getState().activate(accountId);
    void useDaemonConfigStore.getState().activate(accountId);
  }, [accountId]);

  React.useEffect(() => {
    if (!url || !accountId) return;
    const client = new LucidRoomClient({
      url,
      getToken: () => getTokenRef.current(),
      recorderStore: fileFlightRecorderStore, // durable ledger (#314); the client stays expo-agnostic
      onObservedEvent: (event, seq) =>
        setSessions((previous) => ({
          ...previous,
          [CHAT_SESSION]: observeTurn(previous[CHAT_SESSION] ?? [], event, seq),
        })),
      onComputer: (presence) => useComputerStore.getState().receive(accountId, presence),
      onStatus: (s) => {
        useComputerStore.getState().connection(accountId, s);
        setStatus(s);
        if (s !== 'open') setDaemonConnected(false); // stale once our socket drops
        if (s === 'open') setYielded(null); // we hold the room again
      },
      onClose: setCloseCode,
      onYield: setYielded,
      onPresence: (connected, m) => {
        setDaemonConnected(connected);
        if (m) setMachine(m); // remember the name across reconnects
      },
      // Straight into the persisted store rather than React state (#320): the Dashboard is
      // usually not mounted when a board arrives, and the store is what makes a cold open paint
      // the last-known board instead of nothing.
      onAttentionBoard: (boards, writtenAt) =>
        useAttentionStore.getState().setAttention(boards, writtenAt),
      // The daemon pushes a fresh list when the Mac's checkout moves (#121 follow-up); apply it
      // straight to state so the header's branch updates without waiting for the next poll.
      onReposPush: setRepos,
      // Chat frames (M4). Through a ref for the same reason as `getToken`: the sink closes
      // over the query client, and putting it in this effect's deps would tear down and
      // re-dial the socket every time it changed identity.
      onChatEvent: (e) => chatSinkRef.current?.(e),
    });
    clientRef.current = client;
    // Publish for out-of-provider screens (Settings → Daemon Settings). Cleared on
    // teardown so a stale client is never handed out.
    setSharedRoomClient(client);
    void client.connect();
    return () => {
      setSharedRoomClient(null);
      client.close();
    };
  }, [url, accountId]);

  // Re-dial when the app returns to the foreground (the #1 real drop: backgrounded long
  // enough that the socket went stale). We can't trust `status` here — a background freeze
  // suspends the JS timers, so the socket can be dead while status still reads 'open' with
  // no `onclose` ever fired. `resumeForeground` judges liveness by the inbound-frame clock
  // instead and forces a fresh dial before the user can send onto a dead socket.
  React.useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      const client = clientRef.current;
      if (state === 'active') {
        client?.resumeForeground();
        // Ankit's auto-heal-on-visible-blank: a dead/"Stopped"/blank bubble should heal itself on
        // return, not only after a reconnect. If the socket SURVIVED the background (a short lock)
        // neither `status` nor daemon presence changes, so the recovery effect below never re-fires
        // — pull any reply-less turn right here. A longer freeze that dropped the socket reconnects
        // instead → that effect fires once it's open+present, and `client.pull` dedups the overlap.
        if (client?.getStatus() === 'open' && daemonConnectedRef.current)
          syncInflightTurnsRef.current();
      } else if (state === 'background') client?.noteBackground();
    });
    return () => sub.remove();
  }, []);

  // Presence arrives before the capability handshake. Fetch when each read becomes
  // available, including a late hello from a computer already connected to the relay.
  React.useEffect(() => {
    if (canReadRepos) clientRef.current?.listRepos(setRepos);
  }, [canReadRepos]);
  React.useEffect(() => {
    if (canReadConfig) useDaemonConfigStore.getState().hydrate();
  }, [canReadConfig]);

  // Diagnostics accessors for the dev transparency panel — stable identities that read
  // the live client on demand (the panel polls; we never re-render the screen per event).
  const getSnapshot = React.useCallback(() => clientRef.current?.snapshot() ?? null, []);
  const getDiagLog = React.useCallback(() => clientRef.current?.getDiagLog() ?? [], []);
  // The durable per-message ledger (#314) — every prompt turn's lifecycle keyed by requestId.
  const getLedger = React.useCallback(() => clientRef.current?.getLedger() ?? [], []);
  // Ship the flight recorder to the Mac (#314, step 4) — the "Send incident to Mac" action.
  const sendIncident = React.useCallback(
    (
      handlers: {
        onAck: (ack: { written: boolean; path?: string; summary?: string }) => void;
        onError?: (message: string) => void;
      },
      opts?: { focusRequestId?: string; reason?: string }
    ) => clientRef.current?.sendIncident(handlers, opts),
    []
  );

  // Hydrate persisted sessions once on mount…
  React.useEffect(() => {
    let alive = true;
    void loadSessions().then((data) => {
      if (alive && data) {
        const healed = healOrphanedTurns(data.sessions);
        setSessions(healed);
        setSessionIds(data.sessionIds);
        setActiveRepo(data.activeRepo ?? null);
        // Restore the open-tab strip; if an older save predates it, seed from any repo
        // sessions that still have history so past coding tabs reappear as tabs.
        const seeded = data.openRepos?.length
          ? data.openRepos
          : Object.keys(healed).filter((k) => k !== CHAT_SESSION && healed[k]!.length);
        const withActive =
          data.activeRepo && !seeded.includes(data.activeRepo)
            ? [...seeded, data.activeRepo]
            : seeded;
        setOpenRepos(withActive);
        setModes(data.modes ?? {});
        setTurnBranches(data.turnBranches ?? {});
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
    const t = setTimeout(
      () => void saveSessions({ sessions, sessionIds, activeRepo, openRepos, modes, turnBranches }),
      600
    );
    return () => clearTimeout(t);
  }, [sessions, sessionIds, activeRepo, openRepos, modes, turnBranches]);

  // Mark a session as the one being viewed (or null when nothing specific is). Opening
  // a session clears its attention dot. Called by each screen on focus / view change.
  const setViewing = React.useCallback((id: string | null) => {
    viewingRef.current = id;
    setViewingState(id);
    if (id == null) return;
    setNeedsAttention((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  // Open a repo as a Code tab: add it to the strip if new, and focus it. Used by the
  // wheel picker and by a fresh clone — both should stack a tab, not replace one.
  const openRepo = React.useCallback((id: string) => {
    if (!id) return;
    setOpenRepos((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setActiveRepo(id);
    setFocusNonce((n) => n + 1); // signal the Code tab to close the wheel and show this chat
  }, []);

  /**
   * Where `repoId`'s turns actually run: its own setting, else the global default (#121).
   *
   * A daemon that vetoes in-place is honoured here rather than at send time, but only when
   * it has actually said so — `allowInPlace` is undefined until the repo list arrives, and
   * guessing "no" then would silently downgrade a session while the socket is still opening.
   * If we're wrong, the daemon refuses the turn and says why.
   */
  const modeFor = React.useCallback(
    (repoId: string): WorkspaceMode => {
      const mode = modes[repoId] ?? defaultWorkspaceMode;
      if (mode === 'in-place' && repos.find((r) => r.id === repoId)?.allowInPlace === false)
        return 'worktree';
      return mode;
    },
    [modes, defaultWorkspaceMode, repos]
  );

  // Build the streaming callbacks that fill ONE lucid message (`lucidId`) in `session`. Shared
  // by a fresh turn (runTurn) and a recovery PULL (syncInflightTurns): with `resetOnFirstFrame`,
  // the first pulled frame wipes the persisted partial reply first, so a from-seq-1 replay
  // rebuilds the reply cleanly instead of doubling what we already had on disk (used only when
  // there's no persisted `lastSeq` to resume from — otherwise the pull appends the gap).
  const makeCallbacks = React.useCallback(
    (session: string, lucidId: string, opts?: { resetOnFirstFrame?: boolean }): AskCallbacks => {
      const patch = (fn: (m: AskMessage) => AskMessage) =>
        setSessions((prev) => ({
          ...prev,
          [session]: (prev[session] ?? []).map((m) => (m.id === lucidId ? fn(m) : m)),
        }));

      // A turn can bounce back from a lull — 'interrupted' (a drop/timeout the client is still
      // recovering from) or a settled 'incomplete' — when a real event lands after a reconnect
      // (LucidRoomClient's lost/recover bookkeeping + the relay's #88 replay). Resume streaming
      // and clear the stale note. On a RECOVERY's first frame also wipe the persisted partial
      // reply (#143), since the relay replays from seq 1 and would otherwise double it; a normal
      // turn starts already-cleared, so this is a no-op there and its partial `text` is kept.
      let cleared = !opts?.resetOnFirstFrame;
      const prep = (m: AskMessage): AskMessage => {
        let r: AskMessage =
          m.state === 'interrupted' || m.state === 'incomplete'
            ? { ...m, state: 'streaming', note: undefined }
            : m;
        if (!cleared) {
          cleared = true;
          r = { ...r, text: '', tools: [] };
        }
        return r;
      };

      // Tokens land far faster than the UI needs to repaint, and each one used to be its own
      // setSessions. Buffer them and commit ~25×/sec instead. Every other callback flushes
      // first: `onToolCall` records `afterChars: text.length`, so a tool row would anchor at
      // the wrong offset if buffered text hadn't landed yet.
      let buffered = '';
      // The seq of the last buffered delta, committed WITH its text in `flush` — so `lastSeq`
      // never runs ahead of the text on disk, and a kill mid-turn loses the frame and its seq
      // together (the pull then re-fetches exactly what was lost).
      let bufferedSeq: number | undefined;
      let flushTimer: ReturnType<typeof setTimeout> | null = null;
      const flush = () => {
        if (flushTimer) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        if (!buffered) return;
        const chunk = buffered;
        buffered = '';
        const seq = bufferedSeq;
        bufferedSeq = undefined;
        patch((m) => {
          const r = prep(m);
          return {
            ...r,
            text: r.text + chunk,
            state: 'streaming',
            ...(seq !== undefined ? { lastSeq: seq } : {}),
          };
        });
      };

      return {
        onDelta: (t, seq) => {
          buffered += t;
          if (seq !== undefined) bufferedSeq = seq;
          if (!flushTimer) flushTimer = setTimeout(flush, DELTA_FLUSH_MS);
        },
        onToolCall: (name, phase, seq) => {
          if (phase === 'start') {
            flush();
            patch((m) => {
              const r = prep(m);
              return {
                ...r,
                tools: [...(r.tools ?? []), { name, afterChars: r.text.length }],
                state: 'streaming',
                ...(seq !== undefined ? { lastSeq: seq } : {}),
              };
            });
          }
        },
        onCodeResult: (diff, branch, mode, movedFrom, seq) => {
          flush();
          patch((m) => ({
            ...prep(m),
            diff,
            branch,
            mode,
            movedFrom,
            state: 'streaming',
            ...(seq !== undefined ? { lastSeq: seq } : {}),
          }));
          if (branch)
            setTurnBranches((prev) =>
              prev[session] === branch ? prev : { ...prev, [session]: branch }
            );
        },
        onSession: (sessionId, seq) => {
          sessionIdsRef.current = { ...sessionIdsRef.current, [session]: sessionId };
          setSessionIds((prev) => ({ ...prev, [session]: sessionId }));
          patch((m) => ({ ...m, lastSeq: seq ?? m.lastSeq }));
        },
        onDone: (full, meta) => {
          flush();
          patch((m) => {
            const r = prep(m);
            const summary = full || r.text;
            // A coding turn (its `code_result` already set `diff`) replaces the long streamed
            // narration with a short summary here — keep that narration as `log` so the bubble can
            // reveal it on demand. Only when it genuinely differs from the summary: a pod chat
            // streams its own answer, so there's nothing separate to stash. `r.log ??` makes it
            // stick if `onDone` ever fires twice (recovery replay) instead of clobbering it.
            const isCoding = r.diff !== undefined;
            const narration = r.text.trim();
            const log =
              r.log ?? (isCoding && narration && narration !== summary.trim() ? r.text : undefined);
            return {
              ...r,
              text: summary,
              log,
              state: 'done',
              approvals: undefined,
              freshStart: meta.freshStart || undefined,
            };
          });
          // Write the ref as well as the state, and do it BEFORE settling. The next queued turn
          // dispatches synchronously from `settleTurn` below, so it reads this ref before React
          // has re-rendered — state alone would hand it the previous turn's handle, which is the
          // exact failure the phone-side queue exists to avoid.
          if (meta.sessionId) {
            sessionIdsRef.current = { ...sessionIdsRef.current, [session]: meta.sessionId };
            setSessionIds((prev) => ({ ...prev, [session]: meta.sessionId as string }));
          }
          // Reply landed in a session you're not viewing → flag it for attention.
          if (session !== viewingRef.current) {
            setNeedsAttention((prev) => {
              if (prev.has(session)) return prev;
              const next = new Set(prev);
              next.add(session);
              return next;
            });
          }
          settleTurnRef.current(session, lucidId);
        },
        onApproval: (approval, seq) => {
          flush();
          patch((m) => ({
            ...prep(m),
            lastSeq: seq ?? m.lastSeq,
            approvals: [...(m.approvals ?? []).filter((a) => a.id !== approval.id), approval],
          }));
        },
        onApprovalResolved: (id, seq) => {
          patch((m) => ({
            ...m,
            lastSeq: seq ?? m.lastSeq,
            approvals: m.approvals?.filter((a) => a.id !== id),
          }));
        },
        onCancelled: () => {
          flush();
          patch((m) => ({ ...prep(m), state: 'cancelled', approvals: undefined }));
          settleTurnRef.current(session, lucidId);
        },
        // A drop/timeout mid-turn — keep the partial reply and mark it recoverable so the
        // UI shows a reconnecting spinner (not a red error); the daemon may still replay it.
        onInterrupted: (msg) => {
          flush();
          patch((m) => ({ ...m, state: 'interrupted', note: msg || undefined }));
        },
        // The recovery window elapsed — settle the (kept) partial reply as a cut-off answer.
        // A late replay delta can still resume it (see `prep`), so nothing is latched shut.
        onGaveUp: () => {
          flush();
          patch((m) => (m.state === 'interrupted' ? { ...m, state: 'incomplete' } : m));
          settleTurnRef.current(session, lucidId, false);
        },
        // A genuine daemon error — keep any partial text, surface the message as a note.
        onError: (msg) => {
          flush();
          patch((m) => ({ ...m, state: 'error', note: msg, approvals: undefined }));
          settleTurnRef.current(session, lucidId, false);
        },
      };
    },
    []
  );

  // Dispatch the turn at the front of `session`'s queue, if anything is waiting and nothing is
  // already running there. Turns run strictly one at a time per session; separate sessions are
  // independent, so two repos still work in parallel.
  //
  // The `resume` handle is resolved HERE rather than when you hit send, and that ordering is the
  // whole reason the queue lives on the phone. It's only written when a turn finishes (`onDone`
  // below), so a turn queued behind a running one would otherwise carry the handle from before
  // that turn — answering memoryless on chat, and on the Code tab arriving with no handle at all,
  // which makes the daemon treat the workspace as `fresh` and delete the worktree and branch the
  // previous turn just committed to.
  const dispatchNext = React.useCallback(
    (session: string) => {
      if (runningRef.current[session]) return; // one at a time
      const steering = steeringRef.current.get(session);
      if (steering) {
        steering.dispatchAfter = true;
        return;
      }
      const next = queueRef.current[session]?.[0];
      if (!next) return;
      const client = clientRef.current;
      if (
        !client ||
        !client.availability(
          session === CHAT_SESSION ? 'ask' : 'code',
          sessionProvider(sessionIdsRef.current[session])
        ).canSend
      )
        return;

      queueRef.current[session] = queueRef.current[session]!.slice(1);
      runningRef.current[session] = next.lucidId;
      setSessions((prev) => ({
        ...prev,
        [session]: (prev[session] ?? []).map((m) =>
          m.id === next.lucidId ? { ...m, state: 'streaming' } : m
        ),
      }));

      // `requestId` is stamped only now, never at enqueue: `syncInflightTurns` pulls any lucid
      // turn that has one but no content, and the daemon would answer "no longer available to
      // resume" for a request it has never seen — settling the turn before it ever ran.
      const requestId = next.invoke(makeCallbacks(session, next.lucidId), {
        resume: sessionIdsRef.current[session],
      });
      setSessions((prev) => ({
        ...prev,
        [session]: (prev[session] ?? []).map((m) =>
          m.id === next.lucidId ? { ...m, requestId } : m
        ),
      }));
    },
    [makeCallbacks]
  );
  const dispatchNextRef = React.useRef(dispatchNext);
  dispatchNextRef.current = dispatchNext;

  // A turn reached a terminal state — free the lane and start whatever is behind it. Guarded on
  // the id so a late frame from an already-settled turn can't pull the next one forward twice.
  const settleTurn = React.useCallback((session: string, lucidId: string, continueQueue = true) => {
    if (runningRef.current[session] !== lucidId) return;
    delete runningRef.current[session];
    if (continueQueue) dispatchNextRef.current(session);
  }, []);
  settleTurnRef.current = settleTurn;

  // Append a user turn + a Lucid turn to `session`'s transcript, then either send it now or park
  // it behind whatever is already running there. Either way the pair lands in the transcript
  // immediately, so a queued message is visible the moment you send it.
  const runTurn = React.useCallback(
    (session: string, userLabel: string, invoke: TurnInvoke, userImages?: { uri: string }[]) => {
      const userId = `u-${nextStamp()}`;
      const lucidId = `l-${nextStamp()}`;
      setSessions((prev) => ({
        ...prev,
        [session]: [
          ...(prev[session] ?? []),
          {
            id: userId,
            role: 'user',
            text: userLabel,
            ...(userImages?.length ? { images: userImages } : {}),
          },
          { id: lucidId, role: 'lucid', text: '', state: 'queued' },
        ],
      }));
      setCloseCode(null);

      queueRef.current[session] = [
        ...(queueRef.current[session] ?? []),
        { lucidId, prompt: userLabel, invoke },
      ];
      dispatchNextRef.current(session);
    },
    []
  );

  // ── Automatic turn recovery (durable pull) ────────────────────────────────────────────────
  // An interrupted turn — a mid-turn phone reconnect, an app relaunch, an API restart, or a
  // daemon-side socket drop — is recovered by PULLING its tail from the daemon's durable turn
  // log (#…), never by re-running it. The daemon write-ahead-logs every frame keyed by the
  // request id (kept 24h), so `client.pull(requestId, sinceSeq)` replays everything after the
  // seq we already have — including the terminal `done` if it finished while we were away, or a
  // synthesized terminal if the run died. A pull re-fetches produced output, so it's safe even
  // for a coding turn; the "Reconnecting to finish Lucid's reply…" spinner covers the wait, and
  // the turn only settles 'incomplete' (with a one-tap Resend) when the daemon says the log is
  // gone or the Mac stays offline past the grace window. Resend stays MANUAL — re-running is the
  // one path that could duplicate edits.
  // A settled reply-less turn we've already tried to heal once this session — so a turn that's
  // genuinely blank (an empty done, a deliberate stop) isn't re-pulled on every foreground. An
  // 'interrupted' turn is exempt: it's actively recovering and legitimately retries each trigger.
  const healedOnce = React.useRef<Set<string>>(new Set());
  const syncInflightTurns = React.useCallback(() => {
    const client = clientRef.current;
    if (!client) return;
    const now = Date.now();
    for (const [session, msgs] of Object.entries(sessionsRef.current)) {
      for (const m of msgs) {
        if (m.observed) continue;
        if (m.role !== 'lucid' || !m.requestId) continue;
        const hasBody = !!m.text || !!(m.tools && m.tools.length);
        // Ankit's principle — if the user can SEE a turn with no answer, so can the code, and it
        // should pull the reply without being asked. That's an 'interrupted' turn still recovering,
        // or a SETTLED turn showing nothing: a body-less 'done' (the reply vanished under a green
        // dot), an empty 'cancelled' ("Stopped"), or an 'incomplete' cut-off. A pull re-fetches
        // produced output and never re-runs, so one the Mac actually finished fills in, and one
        // that's genuinely gone settles 'incomplete' with a Resend — safe even for a coding turn.
        const blank =
          m.state === 'interrupted' ||
          ((m.state === 'cancelled' || m.state === 'incomplete' || m.state === 'done') && !hasBody);
        if (!blank) continue;
        // Only within the daemon's 24h log window (past it the tail is pruned — a pull can't help).
        const startedAt = Number(m.id.slice(2)); // `l-<ts>`
        if (!(Number.isFinite(startedAt) && now - startedAt < RECOVER_MAX_AGE_MS)) continue;
        if (m.state !== 'interrupted') {
          if (healedOnce.current.has(m.requestId)) continue;
          healedOnce.current.add(m.requestId);
        }
        const sinceSeq = m.lastSeq ?? 0;
        // sinceSeq 0 with existing body = a pre-lastSeq orphan → wipe-then-rebuild from seq 1;
        // sinceSeq > 0 = append the gap cleanly. (The client also refuses to lower an in-memory
        // high-water, so a same-session pull from a stale sinceSeq can't double a live delta.)
        client.pull(
          m.requestId,
          sinceSeq,
          makeCallbacks(session, m.id, { resetOnFirstFrame: sinceSeq === 0 && hasBody })
        );
      }
    }
  }, [makeCallbacks]);
  syncInflightTurnsRef.current = syncInflightTurns;

  // Drive recovery once the socket is open AND the Mac's daemon is present in the room (a pull
  // only lands if the daemon is there to serve it). Fires on the first post-hydrate open
  // (relaunch orphans), on a reconnect (same-session drop → turns were marked interrupted), and
  // when the daemon re-joins after being offline (presence flips true). `client.pull` dedups a
  // pull already in flight, so re-firing is a safe retry.
  React.useEffect(() => {
    if (hydrated && status === 'open' && daemonConnected) syncInflightTurns();
  }, [hydrated, status, daemonConnected, syncInflightTurns]);

  // Drain every session's queue when the socket comes back. `dispatchNext` bails when there's no
  // client, which is right — a turn typed offline should wait rather than fail — but nothing else
  // would ever retry it, so without this a message sent while disconnected sits queued forever.
  React.useEffect(() => {
    if (status !== 'open' || !daemonConnected) return;
    for (const session of Object.keys(queueRef.current)) {
      const lastReply = (sessionsRef.current[session] ?? []).findLast(
        (message) => message.role === 'lucid' && message.state !== 'queued'
      );
      if (
        !lastReply ||
        lastReply.resent ||
        !['interrupted', 'incomplete', 'error'].includes(lastReply.state ?? '')
      )
        dispatchNextRef.current(session);
    }
  }, [status, daemonConnected]);

  // The Lucid pod: ask the general Chat session, resuming its prior Claude session so
  // the thread has memory (continuity). In voice mode (#292) the SENT message carries a
  // "reply will be read aloud, keep it short" nudge while the transcript bubble shows only
  // the user's plain words — the display label and the sent text are already separate here.
  const ask = React.useCallback(
    (prompt: string, options?: { spoken?: boolean; images?: ComposerImage[] }) => {
      const client = clientRef.current;
      const p = prompt.trim();
      const { wire, echo } = splitImages(options?.images);
      if (!client || (!p && !wire)) return;
      const available = client.availability(
        'ask',
        sessionProvider(sessionIdsRef.current[CHAT_SESSION])
      );
      if (!available.canSend) {
        restoreRejectedDraft('chat', { text: p, images: options?.images }, accountId);
        Alert.alert(
          available.title,
          `${available.detail} Your message is saved as an editable draft in Connect a computer.`
        );
        return;
      }
      // Image-only turns display an empty bubble (just the photos) but send a caption so the
      // wire's non-empty-prompt rule holds and Lucid has something to answer.
      const toSend = p || IMAGE_ONLY_ASK_PROMPT;
      const sent = options?.spoken ? withSpokenReplyNudge(toSend) : toSend;
      // `resume` arrives from the dispatcher, and the client is re-read there too — a turn can
      // sit queued across a reconnect, and the client it was typed against may be long gone.
      runTurn(
        CHAT_SESSION,
        p,
        (cb, { resume }) =>
          clientRef.current!.ask(
            sent,
            {
              ...cb,
              onError: (message) => {
                restoreRejectedDraft('chat', { text: p, images: options?.images }, accountId);
                cb.onError(message);
              },
            },
            resume,
            wire
          ),
        echo
      );
    },
    [runTurn, accountId]
  );

  // Re-read the daemon's repo list (ids, live branches, in-place stance). Called on connect,
  // and again whenever a turn is refused — the usual reason is a branch this cache got wrong.
  const refreshRepos = React.useCallback(() => {
    clientRef.current?.listRepos(setRepos);
  }, []);

  // Re-read a repo's open PRs from the daemon (via `gh`), keyed by repo so switching sessions
  // shows the right chip. Fire on Code-tab focus and after a turn — cheap, and a no-op if the
  // daemon/gh can't answer (the result just carries an `error` and an empty list).
  const refreshPrs = React.useCallback((repoId: string, mode?: WorkspaceMode) => {
    if (!repoId) return;
    clientRef.current?.listPrs(repoId, mode, (result) =>
      setPrs((prev) => ({ ...prev, [repoId]: result }))
    );
  }, []);

  // The Code tab: code in `repoId`, resuming that repo's prior Claude session, in the
  // workspace that repo is set to (#121). `expectedBranch` is what the caller last showed
  // the user, so the daemon can refuse a turn aimed at a branch that has since moved.
  const code = React.useCallback(
    (repoId: string, prompt: string, expectedBranch?: string, images?: ComposerImage[]) => {
      const client = clientRef.current;
      const p = prompt.trim();
      const { wire, echo } = splitImages(images);
      if (!client || (!p && !wire) || !repoId) return;
      const available = client.availability('code', sessionProvider(sessionIdsRef.current[repoId]));
      if (!available.canSend) {
        restoreRejectedDraft(`code:${repoId}`, { text: p, images }, accountId);
        Alert.alert(available.title, available.detail);
        return;
      }
      const toSend = p || IMAGE_ONLY_CODE_PROMPT;
      runTurn(
        repoId,
        p,
        (cb, { resume }) =>
          clientRef.current!.code(
            repoId,
            toSend,
            {
              ...cb,
              onError: (m) => {
                restoreRejectedDraft(`code:${repoId}`, { text: p, images }, accountId);
                refreshRepos();
                cb.onError(m);
              },
            },
            // Resolved at dispatch. A queued coding turn that sent `undefined` here would make
            // the daemon rebuild the workspace `fresh` and wipe the previous turn's branch.
            resume,
            modeFor(repoId),
            expectedBranch,
            wire
          ),
        echo
      );
    },
    [runTurn, modeFor, refreshRepos, accountId]
  );

  // Re-send the prompt behind a settled turn (the Resend affordance on a cut-off reply, shown
  // once recovery has given up). The prompt is the user message immediately before this reply
  // in its session; route it back through the same surface — Chat, or the repo's coding session.
  const resend = React.useCallback(
    (session: string, lucidId: string) => {
      const msgs = sessionsRef.current[session] ?? [];
      const idx = msgs.findIndex((m) => m.id === lucidId);
      if (idx < 1) return;
      const prompt = msgs
        .slice(0, idx)
        .reverse()
        .find((m) => m.role === 'user')?.text;
      if (!prompt) return;
      // Retire this reply's Resend affordance the instant we retry, so it can't be tapped again to
      // spawn duplicate turns (it otherwise stays 'incomplete'/'error' forever and keeps the button).
      setSessions((prev) => ({
        ...prev,
        [session]: (prev[session] ?? []).map((m) =>
          m.id === lucidId ? { ...m, resent: true } : m
        ),
      }));
      if (session === CHAT_SESSION) ask(prompt);
      else code(session, prompt);
    },
    [ask, code]
  );

  /**
   * Request a briefing on demand.
   *
   * NO CALLER as of #326 — its only one was the header button on the Ask screen, which retired
   * when Lucid became a voice overlay. Kept rather than deleted because the direction is that
   * Lucid should *present* the briefing rather than wait to be asked (#320), and this is the seam
   * that work will use. If that doesn't land, delete this.
   */
  const briefing = React.useCallback(
    (session: string) => {
      const client = clientRef.current;
      if (!client) return;
      runTurn(session, '📋 Briefing', (cb) => client.briefing(cb));
    },
    [runTurn, accountId]
  );

  // The connection toast's only action, on every state it offers one — so it always means "use
  // Lucid on this device", and `useHere` covers both jobs: an ordinary redial, plus the takeover
  // claim needed when another device (or its zombie socket) is holding the room.
  const reconnect = React.useCallback(() => {
    setCloseCode(null);
    setYielded(null);
    clientRef.current?.useHere();
  }, []);

  // Stop a session's in-flight turn (composer's stop button). `client.stop` aborts on the
  // daemon AND settles the turn locally the same instant — so a wedged run that never echoes
  // `cancelled` (e.g. a hung Bash) can't leave the turn pinned 'streaming', with a dead stop
  // button and a composer stuck disabled. `onCancelled` flips state → 'cancelled', which drops
  // `sending` and re-enables the composer so the user can ask again.
  // Stop the turn that's actually on the wire. Targets `runningRef` rather than the first
  // streaming message: with a queue there can be several unsettled turns in a transcript, and the
  // oldest one is not necessarily the live one. Queued turns behind it are untouched — stopping
  // the current answer isn't the same as abandoning everything you lined up.
  const stop = React.useCallback(
    (session: string) => {
      const client = clientRef.current;
      const runningId = runningRef.current[session];
      if (!client || !runningId) return;
      const running = (sessions[session] ?? []).find((m) => m.id === runningId);
      if (running?.requestId) client.stop(running.requestId);
    },
    [sessions]
  );

  /** Drop a turn that hasn't been sent yet. Nothing to cancel on the wire — it only ever existed
   *  on the phone — so this removes the queue entry and its transcript bubbles outright. */
  const dropQueued = React.useCallback((session: string, lucidId: string) => {
    if (steeringRef.current.get(session)?.lucidId === lucidId) return;
    const queue = queueRef.current[session];
    if (!queue?.some((q) => q.lucidId === lucidId)) return; // already running, or gone
    queueRef.current[session] = queue.filter((q) => q.lucidId !== lucidId);
    setSessions((prev) => {
      const msgs = prev[session];
      if (!msgs) return prev;
      const at = msgs.findIndex((m) => m.id === lucidId);
      if (at < 0) return prev;
      // The user bubble immediately precedes its lucid bubble (both appended by `runTurn`), so
      // the pair goes together — leaving the prompt behind would read as a message Lucid ignored.
      const from = at > 0 && msgs[at - 1]!.role === 'user' ? at - 1 : at;
      return { ...prev, [session]: [...msgs.slice(0, from), ...msgs.slice(at + 1)] };
    });
  }, []);

  /** Everything waiting on a session, oldest first — what the queue strip renders. */
  const queuedTurns = React.useCallback(
    (session: string): { lucidId: string; prompt: string }[] =>
      (queueRef.current[session] ?? []).map((q) => ({ lucidId: q.lucidId, prompt: q.prompt })),
    []
  );

  // Close a coding session: drop its transcript + resume handle. If it was the repo
  // on screen, fall back to another open coding session; if none remain, go to null so
  // the repo wheel takes over. The in-flight turn, if any, finishes on the Mac untouched.
  const closeSession = React.useCallback((key: string) => {
    setActiveRepo((cur) => {
      if (cur !== key) return cur;
      // Fall back to the neighbouring open tab; null (→ wheel) when it was the last.
      const rest = openReposRef.current.filter((k) => k !== key);
      return rest.length ? rest[rest.length - 1]! : null;
    });
    // Same reason as `clearSession`: queued turns live only on the phone, so closing the session
    // has to drop them or they'd dispatch into a transcript that no longer exists.
    delete queueRef.current[key];
    setOpenRepos((prev) => prev.filter((k) => k !== key));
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
  }, []);

  // End a session's THREAD without touching what's on screen: drop the Claude resume handle so
  // the next turn starts fresh, the branch that turn would have compared against, and anything
  // still queued on the phone (those turns would otherwise dispatch resuming a session id that
  // no longer exists). The transcript is deliberately left alone. It's phone-side display state,
  // and ending a thread is not a reason to throw away what the user already read.
  const forgetThread = React.useCallback((key: string) => {
    delete queueRef.current[key];
    setSessionIds((prev) => {
      if (!(key in prev)) return prev;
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
    // The recorded branch belonged to a conversation that no longer exists, so keeping it
    // would have the next turn compare against a session the user already discarded.
    setTurnBranches((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  // Clear a session's conversation without closing its tab: wipe the transcript AND end the
  // thread, so the next turn starts genuinely fresh (otherwise Lucid would silently "remember"
  // what you just cleared). The tab (openRepos) stays. This is the one path that discards a
  // transcript, and it's a deliberate user action — the Clear row in the session actions menu.
  const clearSession = React.useCallback(
    (key: string) => {
      forgetThread(key);
      setSessions((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    },
    [forgetThread]
  );

  /**
   * Changing the global default must not move a session that's already running somewhere —
   * that would end its conversation, and (into worktree) discard what it committed. So when
   * the user changes it, every repo still following the default that has a session gets
   * pinned to the mode it was running under. The new default is for repos opened from here on.
   *
   * Both stores hydrate asynchronously, and zustand's rehydration *changes*
   * `defaultWorkspaceMode` from its initial value — which looks exactly like a user flipping
   * the switch. So nothing is pinned until both have settled; until then we only record the
   * baseline to compare against.
   */
  const prevDefaultRef = React.useRef<WorkspaceMode | null>(null);
  React.useEffect(() => {
    const prev = prevDefaultRef.current;
    prevDefaultRef.current = defaultWorkspaceMode;
    if (!hydrated || !envHydrated || prev === null || prev === defaultWorkspaceMode) return;
    setModes((current) => {
      const pinned = { ...current };
      for (const repoId of new Set([
        ...openReposRef.current,
        ...Object.keys(sessionIdsRef.current),
      ])) {
        if (repoId && !(repoId in pinned)) pinned[repoId] = prev;
      }
      return pinned;
    });
  }, [defaultWorkspaceMode, hydrated, envHydrated]);

  // Switch where a repo's turns run (#121). Claude Code keys session history by working
  // directory, so the new workspace is a different cwd and the old resume handle is dead there
  // (a turn sent with it would hang until the daemon's first-output deadline gave up). So the
  // thread ends here. The TRANSCRIPT doesn't: it lives on the phone, and Squad never writes to
  // it (the board replaces it, and its composer routes to workers), so wiping it on a switch
  // meant a Solo → Squad → Solo round trip silently deleted a conversation the mode in
  // between neither displayed nor added to. Discarding a transcript is the Clear row's job.
  //
  // What the switch does cost is Lucid's memory of what's still on screen, so leave a marker
  // saying so. Otherwise the next turn answers against bubbles it has never seen and the
  // context loss is invisible, which is the failure `freshStart` already exists to make
  // visible.
  const setRepoMode = React.useCallback(
    (repoId: string, mode: WorkspaceMode) => {
      setModes((prev) => (prev[repoId] === mode ? prev : { ...prev, [repoId]: mode }));
      forgetThread(repoId);
      setSessions((prev) => {
        const msgs = prev[repoId];
        if (!msgs?.length) return prev; // nothing above it to disclaim
        const marker: AskMessage = {
          id: `n-${nextStamp()}`,
          role: 'notice',
          text:
            mode === 'in-place'
              ? 'Switched to Solo — new thread. Lucid doesn’t remember the messages above.'
              : 'Switched to Squad — new thread. Lucid doesn’t remember the messages above.',
        };
        // Hopping back and forth would otherwise stack markers, and only the last one is true:
        // replace a trailing notice rather than adding to it.
        const kept = msgs[msgs.length - 1]!.role === 'notice' ? msgs.slice(0, -1) : msgs;
        // Nothing left above it (a cleared session switched twice) means there is no context
        // loss to announce, and a lone marker would only crowd out the mode's empty-state note.
        if (!kept.length) {
          const next = { ...prev };
          delete next[repoId];
          return next;
        }
        return { ...prev, [repoId]: [...kept, marker] };
      });
    },
    [forgetThread]
  );

  // Clone a repo from a git URL (#78). Streams progress to `onProgress`; on success
  // refreshes the picker, opens the new repo session, and calls `onDone(repoId)`.
  const cloneRepo = React.useCallback(
    (
      url: string,
      handlers: {
        onProgress: (t: string) => void;
        onDone: (repoId: string) => void;
        onError: (m: string) => void;
      }
    ) => {
      const client = clientRef.current;
      if (!client) return;
      client.clone(url, {
        onDelta: handlers.onProgress,
        onCloneResult: (repoId) => {
          client.listRepos(setRepos); // new repo now discoverable
          openRepo(repoId); // add + focus the new repo tab on the Code tab
          handlers.onDone(repoId);
        },
        onDone: () => {},
        onError: handlers.onError,
      });
    },
    [openRepo]
  );

  const steerQueued = React.useCallback(
    async (session: string, lucidId: string): Promise<void> => {
      if (steeringRef.current.has(session)) return;
      const queued = queueRef.current[session]?.find((turn) => turn.lucidId === lucidId);
      if (!queued) throw new Error('This message is no longer queued.');
      const messages = sessionsRef.current[session] ?? [];
      const at = messages.findIndex((message) => message.id === lucidId);
      const user = at > 0 ? messages[at - 1] : undefined;
      if (user?.role !== 'user' || !user.text.trim() || user.images?.length)
        throw new Error('Messages with attachments need to run as a separate turn.');
      const client = clientRef.current;
      const runningId = runningRef.current[session];
      const active = messages.findLast(
        (message) =>
          (!runningId || message.id === runningId) &&
          !message.observed &&
          message.role === 'lucid' &&
          (message.state === 'streaming' || message.state === 'interrupted')
      );
      if (!client || !active?.requestId) throw new Error('There is no active turn to correct.');
      const steering = { lucidId, dispatchAfter: false };
      steeringRef.current.set(session, steering);
      try {
        await client.steer(active.requestId, queued.prompt);
        // Keep the original user bubble; only the queued reply placeholder goes away.
        // A rejected correction leaves both the queue and transcript untouched.
        queueRef.current[session] = (queueRef.current[session] ?? []).filter(
          (turn) => turn.lucidId !== lucidId
        );
        setSessions((previous) =>
          previous[session]
            ? {
                ...previous,
                [session]: previous[session].filter((message) => message.id !== lucidId),
              }
            : previous
        );
      } finally {
        steeringRef.current.delete(session);
        if (steering.dispatchAfter) dispatchNextRef.current(session);
      }
    },
    []
  );

  // A fresh object literal here would re-render every `useLucid()` consumer on every streamed
  // token — including the chat tab you aren't looking at, which stays mounted. The callbacks
  // below are already useCallback-stable, so only real state changes propagate.
  return React.useMemo(
    () => ({
      sessions,
      sessionIds,
      status,
      closeCode,
      yielded,
      daemonConnected,
      machine,
      repos,
      prs,
      refreshPrs,
      modes,
      modeFor,
      setRepoMode,
      turnBranches,
      activeRepo,
      setActiveRepo,
      focusNonce,
      openRepos,
      openRepo,
      needsAttention,
      hydrated,
      viewing,
      setViewing,
      ask,
      code,
      resend,
      briefing,
      reconnect,
      stop,
      steerQueued,
      dropQueued,
      queuedTurns,
      closeSession,
      clearSession,
      cloneRepo,
      getSnapshot,
      getDiagLog,
      getLedger,
      sendIncident,
    }),
    [
      sessions,
      sessionIds,
      status,
      closeCode,
      yielded,
      daemonConnected,
      machine,
      repos,
      prs,
      refreshPrs,
      modes,
      modeFor,
      setRepoMode,
      turnBranches,
      activeRepo,
      focusNonce,
      openRepos,
      openRepo,
      needsAttention,
      hydrated,
      viewing,
      setViewing,
      ask,
      code,
      resend,
      briefing,
      reconnect,
      stop,
      steerQueued,
      dropQueued,
      queuedTurns,
      closeSession,
      clearSession,
      cloneRepo,
      getSnapshot,
      getDiagLog,
      getLedger,
      sendIncident,
    ]
  );
}

export type LucidValue = ReturnType<typeof useLucidAskState>;

const LucidContext = React.createContext<LucidValue | null>(null);

/** Mount above the tab navigator so the Lucid pod and Code tab share one room socket. */
export function LucidProvider({ children }: { children: React.ReactNode }) {
  const value = useLucidAskState();
  return <LucidContext.Provider value={value}>{children}</LucidContext.Provider>;
}

export function useLucid(): LucidValue {
  const v = React.useContext(LucidContext);
  if (!v) throw new Error('useLucid must be used within a LucidProvider');
  return v;
}

export { EMPTY as EMPTY_MESSAGES };
