import { withAttachment, withDecisions, type ChatAttachment, type DecisionSet, type ProviderFailure, type SeparateTurnReason } from '@lucidity/shared';
import type { RetryNotice } from '@/lib/retryStatus';
import { hasSavedReplyOutcome, hasTurnBody, needsReplyRecovery, restoreCachedTurn, settleReplyRecovery } from '@/lib/turnRecovery';
import { applyTurnTiming } from '@lucidity/shared';
import { attachmentEcho } from '@/lib/attachmentPayload';
import { restoreVideoDraft } from '@/lib/videoDraft';
import { withArtifact, type Artifact } from '@lucidity/shared';
import { compactDiff, compactDiffs, type DiffChanges } from '@/lib/diffChanges';
import { perf } from '@/lib/perfMeter';
import { observeChatTurn } from '@/lib/observedTurn';
import { anchorSteering, applyTranscriptTiming, settleQueuedMessage, appendTurnDeltas, canResendTurn, createSendingTurn, interruptTurn, stoppableTurn } from '@/lib/chat-transcript';
import { ProjectCaptureProvider } from '@/hooks/useProjectCapture';
import { workingLogText } from '@/lib/workingLog';
import { useComputerStore, useComputerAvailability } from '@/stores/computerStore';
import { useComputerDraftStore, restoreRejectedDraft } from '@/stores/computerDraftStore';
import * as React from 'react';
import { uuidv7 } from 'uuidv7';
import { codeReplyProblem, type CodeReplyDraft } from '@/lib/codeMessageReply';
import { type Attempt, type DispatchContext, type OutboxItem } from '@/lib/outbox';
import { useOutboxStore, isSaved } from '@/stores/outboxStore';
import { useDecisionStore } from '@/stores/decisionStore';
import { useOutbox, uploadSaved, queuesFor, dispatchSavedCode, savedCodeScope } from '@/hooks/useOutbox';
import { useAutomationStore } from '@/stores/automationStore';
import { Alert, AppState } from 'react-native';
import Constants from 'expo-constants';
import { useAuth } from '@clerk/clerk-expo';
import type { ComputerProvider, WorkspaceMode } from '@lucidity/shared';
import { computerAvailability, sessionProvider, withSpokenReplyNudge } from '@lucidity/shared';
import { useEnvStore, ROOM_API_URL } from '@/stores/envStore';
import {
  LucidRoomClient,
  makeMobileCodeRequest,
  roomWsUrl,
  setSharedRoomClient,
  type RoomStatus,
  type DeviceYield,
  type AskCallbacks,
  type RepoRow,
  type PrsResult,
  type ProviderSwitchFields,
} from '@/lib/roomClient';
import { getDeviceId } from '@/lib/deviceId';
import { installedMobileLanOwner, installedMobileLanWriteOwner } from '../modules/paired-lan';
import { mobileLanWrites } from '@/lib/mobileLanWrites';
import { bindVerifiedCodeWrites } from '@/lib/savedCodeDelivery';
import { usePairedLanEnrollment } from './usePairedLanEnrollment';
import { useReadsOnLanOnly } from './useReadsOnLanOnly';
import { getDeviceInstallationProof } from '@/lib/deviceInstallationProof';
import { getControlDevice, currentControlDevice } from '@/lib/controlDevice';
import { COMPUTER_RELEASE_ID } from '@/lib/computer-release';
import { ComputerUpdateProvider } from './useComputerUpdates';
import { loadSessions, saveSessions } from '@/lib/sessionStore';
import { checkoutMessages, type CheckoutContext } from '@/lib/checkoutHistory';
import { HistoryReads } from '@/lib/historyReads';
import { HistoryPages } from '@lucidity/shared';
import { historyKey } from '@/lib/historyPages';
import { readCheckoutHead } from '@/lib/checkoutMigration';
import { useConversationRefresh } from './useConversationRefresh';
import { fileFlightRecorderStore } from '@/lib/flightRecorderStore';
import { useDaemonConfigStore } from '@/stores/daemonConfigStore';
import { useAttentionStore } from '@/stores/attentionStore';
import { useChatEventSink, useTypingExpiry } from '@/hooks/useConversations';
import type { ComposerImage } from '@/lib/imageAttachments';
import {
  PROVIDER_NAMES,
  otherProvider,
  pendingSwitch,
  switchFields,
} from '@/lib/providerHandoff';

export interface AskMessage {
  replyTo?: import('@lucidity/shared').ConversationSource;
  codeReply?: import('@/lib/codeMessageReply').CodeReplyDraft;
  /** Daemon message-source ID. An empty value marks an unsaved projection. */
  replySourceId?: string;
  /** A queue row for a message still saved on this phone. */
  outbox?: { failed?: boolean; unconfirmed?: boolean };
  /** A report saved in the sender's transcript independently of the continuation turn. */
  linkedAgentReply?: boolean;
  linkedAgentHandoffId?: string;
  agentHandoff?: import('@lucidity/shared').AgentHandoff;
  progress?: import('@lucidity/shared').CodingProgress;
  artifacts?: Artifact[];
  attachments?: ChatAttachment[];
  /** Decision cards the agent sent with this reply. */
  decisions?: DecisionSet[];
  attachmentComputerId?: string;
  attachmentRequestId?: string;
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
  compacting?: boolean;
  /** The provider is retrying a failed request. Shown under the orb only while it is the latest frame. */
  retrying?: RetryNotice;
  startedAt?: number;
  finishedAt?: number;
  /** Daemon time at which this turn or accepted correction entered the transcript. */
  transcriptAt?: number;
  /** App context carried with a Fast AI request, retained for retries and provider switches. */
  handoffContext?: string;
  /** Accepted live correction, anchored to the response as it looked when picked up. */
  steering?: { targetId: string; beforeText: string; beforeTools: { name: string; afterChars: number }[] };
  /** Notices only: this conversation moves to another provider from here (see providerHandoff). */
  handoff?: { to: 'claude' | 'codex'; from: 'claude' | 'codex' };
  /** User turns only: thumbnail URIs and optional video metadata for local playback.
   * The base64 thumbnail payload is sent once and not retained in the transcript. */
  images?: import('@/lib/videoTypes').AttachmentEcho[];
  // 'interrupted' = a drop/timeout cut the turn off but it's still recoverable (the client
  //   is reconnecting; the daemon may replay it) → the UI keeps the partial reply and shows
  //   a reconnecting spinner, never a red failure.
  // 'incomplete' = the recovery window elapsed with no reply → a settled, cut-off answer.
  // Queued means the computer acknowledged durable storage; sending is still awaiting receipt.
  state?:
    | 'sending'
    | 'queued'
    | 'streaming'
    | 'done'
    | 'error'
    | 'cancelled'
    | 'interrupted'
    | 'incomplete';
  /** A reason/hint attached to a non-normal end state: the daemon's error text, or the
   *  disconnect/timeout hint. Kept separate from `text` (the real partial reply) so an
   *  error message never clobbers the content Lucid did stream. */
  note?: string;
  /** Stable daemon outcome, retained through live delivery and history replay. */
  errorCode?: string;
  /** A failed provider turn's meaning and original text, for its hint and Details. */
  failure?: ProviderFailure;
  /** An uncertain predecessor keeps this queued instruction held for review. */
  blockedBy?: string;
  /** The computer's queue is paused, or this message is waiting there for internet. */
  paused?: boolean;
  waiting?: boolean;
  /** The turn only waits on a background job: what that means for this reply or queued message. */
  jobWait?: string;
  separateTurn?: SeparateTurnReason;
  /** Keep an idle submission in chat while delivery and startup are pending. */
  submittedWhileIdle?: boolean;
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
  /** Empty on a coding turn; its presence marks one. The diff's text is never kept (see `changes`). */
  diff?: string;
  /** What a coding turn changed: line counts and file names, in place of the diff. */
  changes?: DiffChanges;
  branch?: string;
  /** Where the turn ran. Decides whether `diff` is committed on `branch` (worktree) or sitting
   *  uncommitted in the user's checkout (in-place, #128) — the bubble must not claim otherwise. */
  mode?: WorkspaceMode;
  /** The daemon couldn't resume the prior Claude session and answered from a fresh,
   *  memoryless one — so this reply has no memory of earlier turns. Surfaced as a small
   *  note on the bubble so a silent context reset (the #107 wipe) is never invisible. */
  freshStart?: boolean;
  /** Historical branch provenance for in-place turns; routine checkout changes are not warnings. */
  movedFrom?: string;
  checkpointWarning?: string;
  /** Coding progress retained for the working disclosure, excluding the final answer in `text`. */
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
const IMAGE_ONLY_CODE_PROMPT = 'Inspect the attachments.';

/** Split picked attachments into the wire payload (base64, sent once) and the local echo
 *  (uri only, kept on the user bubble). Returns undefineds when there are no images. */
function splitImages(images?: ComposerImage[]) {
  if (!images?.length) return { wire: undefined, echo: undefined };
  return {
    wire: images.map((i) => ({ mediaType: i.mediaType, dataBase64: i.dataBase64, video: i.video, file: i.file, upload: i.upload, imageUpload: i.imageUpload })),
    echo: images.map(attachmentEcho),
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

type TurnInvoke = (
  cb: AskCallbacks,
  ctx: { resume?: string; afterRequestId?: string; switchTo?: ProviderSwitchFields }
) => string;

/** How long streamed tokens accumulate before one commit (~25 repaints/sec). */
const DELTA_FLUSH_MS = 40;

// Preserve receipts and partial output while the automatic read paths catch up.
function healOrphanedTurns(sessions: Record<string, AskMessage[]>, now = Date.now()): Record<string, AskMessage[]> {
  return Object.fromEntries(Object.entries(sessions).map(([key, messages]) => [key,
    messages.flatMap(message => {
      const restored = restoreCachedTurn(message, now);
      return restored ? [restored] : [];
    }),
  ]));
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
  const readsOnLanOnly = useReadsOnLanOnly();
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
  const persistRef = React.useRef((_contexts?: Record<string, CheckoutContext>): Promise<void> => Promise.resolve());
  const [checkoutContexts, setCheckoutContexts] = React.useState<Record<string, CheckoutContext>>({});
  const checkoutContextsRef = React.useRef(checkoutContexts);
  checkoutContextsRef.current = checkoutContexts;
  const mainLoads = React.useRef(new HistoryReads());
  const [mainPages] = React.useState(() => new HistoryPages());
  const mainVersions = React.useRef(new Map<string, number>());
  const mainClearing = React.useRef(new Set<string>());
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
  const [closedDesktopRepos, setClosedDesktopRepos] = React.useState<Record<string, string[]>>({});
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
  const submittedRef = React.useRef<Record<string, { requestId: string; lucidId: string }>>({});
  const steeringRef = React.useRef(new Set<string>());
  const runningRef = React.useRef<Record<string, string>>({});
  // Terminal callbacks clear local tracking without advancing the daemon-owned queue.
  const settleTurnRef = React.useRef<(session: string, lucidId: string) => void>(() => {});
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
  const healedOnce = React.useRef<Set<string>>(new Set());
  const syncInflightTurnsRef = React.useRef<(onlyMissing?: boolean) => void>(() => {});

  // Settings lives outside LucidProvider, so the global default rides the env store rather
  // than this context — it's the one piece of coding state a non-Code screen has to write.
  const defaultWorkspaceMode = useEnvStore((s) => s.defaultWorkspaceMode);
  // Whether that store has finished reading SecureStore. Until it has, its value is the
  // code default, not the user's — see the pinning effect below.
  const [envHydrated, setEnvHydrated] = React.useState(() => useEnvStore.persist.hasHydrated());
  React.useEffect(() => useEnvStore.persist.onFinishHydration(() => setEnvHydrated(true)), []);
  // Chat uses the hosted relay independently of the REST endpoint. Development
  // builds can explicitly override ROOM_API_URL for an isolated daemon fixture.
  // The device id is read from the keychain, so the URL is null for the first frame or two and
  // the client below waits rather than dialing without one — an anonymous socket falls back to
  // last-writer-wins on the relay, which is the two-device storm (#221) we're avoiding.
  const [deviceId, setDeviceId] = React.useState<string | null>(null);
  const [deviceProfile, setDeviceProfile] = React.useState<import('@lucidity/shared').ControlDeviceProfile>();
  React.useEffect(() => {
    let alive = true;
    void Promise.all([getDeviceId(), getControlDevice()]).then(([id, profile]) => {
      if (alive) { setDeviceId(id); setDeviceProfile(profile); }
    });
    return () => {
      alive = false;
    };
  }, []);
  const url = React.useMemo(
    () => (deviceId && deviceProfile ? roomWsUrl(ROOM_API_URL, deviceId, COMPUTER_RELEASE_ID, deviceProfile) : null),
    [deviceId, deviceProfile]
  );

  React.useEffect(() => {
    void useAutomationStore.getState().activate(accountId ?? null);
    void useOutboxStore.getState().activate(accountId ?? null).catch(() => {});
    if (!accountId) return;
    void useComputerStore.getState().activate(accountId);
    void useComputerDraftStore.getState().activate(accountId);
    void useDecisionStore.getState().activate(accountId);
    void useDaemonConfigStore.getState().activate(accountId);
  }, [accountId]);

  usePairedLanEnrollment(accountId, deviceId, getTokenRef);

  React.useEffect(() => {
    if (!url || !accountId || !deviceId) return;
    const lanOwner = installedMobileLanOwner();
    const client = new LucidRoomClient({
      url,
      pairedLan: lanOwner && { owner: lanOwner, accountId, deviceId },
      indicatorScope: { accountId, deviceId },
      getToken: () => getTokenRef.current(),
      getInstallationProof: getDeviceInstallationProof,
      recorderStore: fileFlightRecorderStore(accountId), // durable ledger (#314); the client stays expo-agnostic
      onObservedEvent: (event, seq, scope) => {
        // Code history owns these receipts and subscribes to their saved output.
        setSessions((previous) => {
          const messages = previous[CHAT_SESSION] ?? [];
          const observed = observeChatTurn(messages, event, seq, scope);
          const next = observed === messages ? messages : observed.map(m => m.attachments && !m.attachmentComputerId ? { ...m, attachmentComputerId: useComputerStore.getState().presence?.computer?.id } : m);
          return next === messages ? previous : { ...previous, [CHAT_SESSION]: next };
        });
      },
      onComputer: (presence) => useComputerStore.getState().receive(accountId, presence),
      onStatus: (s) => {
        useComputerStore.getState().connection(accountId, s);
        setStatus(s);
        if (s !== 'open') setDaemonConnected(false); // stale once our socket drops
        // An open socket may still be read-only. Presence confirms control via onYield.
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
    const writeOwner = installedMobileLanWriteOwner();
    const unbindWrites = writeOwner && bindVerifiedCodeWrites(client, mobileLanWrites(writeOwner, scope => client.pairedCodeWriteState(scope)));
    // An account switch may recreate the client after a rename, without reloading the provider.
    client.setDeviceProfile(currentControlDevice());
    client.activity(AppState.currentState === 'active' ? 'foreground' : 'background');
    clientRef.current = client;
    // Publish for out-of-provider screens (Settings → Daemon Settings). Cleared on
    // teardown so a stale client is never handed out.
    setSharedRoomClient(client);
    void client.connect();
    return () => {
      unbindWrites?.();
      setSharedRoomClient(null);
      if (clientRef.current === client) clientRef.current = null;
      client.close();
    };
  }, [url, accountId, deviceId]);

  // Re-dial when the app returns to the foreground (the #1 real drop: backgrounded long
  // enough that the socket went stale). We can't trust `status` here — a background freeze
  // suspends the JS timers, so the socket can be dead while status still reads 'open' with
  // no `onclose` ever fired. `resumeForeground` judges liveness by the inbound-frame clock
  // instead and forces a fresh dial before the user can send onto a dead socket.
  React.useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      const client = clientRef.current;
      if (state === 'active') {
        healedOnce.current.clear();
        client?.resumeForeground();
        // Ankit's auto-heal-on-visible-blank: a dead/"Stopped"/blank bubble should heal itself on
        // return, not only after a reconnect. If the socket SURVIVED the background (a short lock)
        // neither `status` nor daemon presence changes, so the recovery effect below never re-fires
        // — pull any reply-less turn right here. A longer freeze that dropped the socket reconnects
        // instead → that effect fires once it's open+present, and `client.pull` dedups the overlap.
        if (client?.getStatus() === 'open' && daemonConnectedRef.current)
          syncInflightTurnsRef.current();
      } else if (state === 'background') {
        client?.noteBackground();
        persistRef.current();
      }
    });
    return () => sub.remove();
  }, []);

  // Presence arrives before the capability handshake. Fetch when each read becomes
  // available, including a late hello from a computer already connected to the relay.
  React.useEffect(() => {
    if (canReadRepos) clientRef.current?.listRepos(setRepos);
  }, [canReadRepos]);
  React.useEffect(() => {
    if (canReadConfig || readsOnLanOnly) useDaemonConfigStore.getState().hydrate();
  }, [canReadConfig, readsOnLanOnly]);

  // Diagnostics accessors for the dev transparency panel — stable identities that read
  // the live client on demand (the panel polls; we never re-render the screen per event).
  const getSnapshot = React.useCallback(() => clientRef.current?.snapshot() ?? null, []);
  const getCodeConnection = React.useCallback((computerId?: string) => {
    if (!accountId || !deviceId || useComputerStore.getState().account !== accountId) return;
    return clientRef.current?.codeConnectionInput({ accountId, deviceId, computerId });
  }, [accountId, deviceId]);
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
    void loadSessions(accountId ?? '').then((data) => {
      if (alive && data) {
        // Saved chats from before diffs were dropped still carry them; shed that weight on load.
        const healed = healOrphanedTurns(
          Object.fromEntries(Object.entries(data.sessions).map(([id, messages]) => [id, compactDiffs(messages)]))
        );
        setSessions(healed);
        setSessionIds(data.sessionIds);
        setActiveRepo(data.activeRepo ?? null);
        // Restore the open-tab strip; if an older save predates it, seed from any repo
        // sessions that still have history so past coding tabs reappear as tabs.
        const seeded = data.openRepos ?? Object.keys(healed).filter((k) => k !== CHAT_SESSION && healed[k]!.length);
        const withActive =
          data.activeRepo && !seeded.includes(data.activeRepo)
            ? [...seeded, data.activeRepo]
            : seeded;
        setOpenRepos(withActive);
        setClosedDesktopRepos(data.closedDesktopRepos ?? {});
        setModes(data.modes ?? {});
        setTurnBranches(data.turnBranches ?? {});
        setCheckoutContexts(data.checkoutContexts ?? {});
      }
      hydratedRef.current = true;
      if (alive) setHydrated(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Persist request IDs and receipts immediately, so locking the phone cannot leave
  // accepted work without a local recovery handle. Streamed prose remains debounced.
  React.useLayoutEffect(() => {
    persistRef.current = async (contexts) => {
      if (hydratedRef.current)
        await saveSessions({ sessions: sessionsRef.current, sessionIds: sessionIdsRef.current, activeRepo, openRepos, closedDesktopRepos, modes, turnBranches,
          checkoutContexts: contexts ?? checkoutContextsRef.current }, accountId ?? '');
    };
  }, [sessions, sessionIds, activeRepo, openRepos, closedDesktopRepos, modes, turnBranches, checkoutContexts, accountId]);
  const receiptKey = perf.time('receiptKey', () =>
    Object.values(sessions)
      .flatMap((messages) =>
        messages
          .filter((message) => message.requestId)
          .map((message) => `${message.requestId}:${message.state}`)
      )
      .join('|')
  );
  React.useEffect(() => {
    persistRef.current();
  }, [receiptKey]);

  // …then persist (debounced) on any change, once hydration is done.
  React.useEffect(() => {
    if (!hydratedRef.current) return;
    const t = setTimeout(
      () => void saveSessions({ sessions, sessionIds, activeRepo, openRepos, closedDesktopRepos, modes, turnBranches, checkoutContexts }, accountId ?? ''),
      600
    );
    return () => clearTimeout(t);
  }, [sessions, sessionIds, activeRepo, openRepos, closedDesktopRepos, modes, turnBranches, checkoutContexts, accountId]);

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
    const computer = useComputerStore.getState();
    const computerId = computer.presence?.computer?.id;
    if (computerId && computer.account === accountId) setClosedDesktopRepos(previous => {
      if (!previous[computerId]?.includes(id)) return previous;
      return { ...previous, [computerId]: previous[computerId].filter(repoId => repoId !== id) };
    });
    setOpenRepos((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setActiveRepo(id);
    setFocusNonce((n) => n + 1); // signal the Code tab to close the wheel and show this chat
  }, [accountId]);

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
          [session]: (prev[session] ?? []).map((m) =>
            m.id === lucidId && (session === CHAT_SESSION || !hasSavedReplyOutcome(m)) ? fn(m) : m),
        }));
      // The conversation moved to another provider after this turn started. Its session belongs
      // to the provider left behind, so recording it would quietly undo the switch.
      const movedOn = () => {
        const msgs = sessionsRef.current[session] ?? [];
        const at = msgs.findIndex((m) => m.id === lucidId);
        return at >= 0 && ((session !== CHAT_SESSION && hasSavedReplyOutcome(msgs[at]!)) ||
          msgs.slice(at + 1).some((m) => m.role === 'notice' && !!m.handoff));
      };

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
          r = { ...r, text: '', tools: [], artifacts: [], attachments: [] };
        }
        return r;
      };

      // Tokens land far faster than the UI needs to repaint, and each one used to be its own
      // setSessions. Buffer them and commit ~25×/sec instead. Every other callback flushes
      // first: `onToolCall` records `afterChars: text.length`, so a tool row would anchor at
      // the wrong offset if buffered text hadn't landed yet.
      let buffered: { text: string; seq?: number }[] = [];
      // The seq of the last buffered delta, committed WITH its text in `flush` — so `lastSeq`
      // never runs ahead of the text on disk, and a kill mid-turn loses the frame and its seq
      // together (the pull then re-fetches exactly what was lost).
      let flushTimer: ReturnType<typeof setTimeout> | null = null;
      const flush = () => {
        if (flushTimer) {
          clearTimeout(flushTimer);
          flushTimer = null;
        }
        if (!buffered.length) return;
        const chunks = buffered;
        buffered = [];
        patch((m) => appendTurnDeltas(m, chunks, prep));
      };

      let timing: import('@lucidity/shared').TurnTiming = {};
      return {
        onTiming: frame => {
          const next = applyTurnTiming(timing, frame);
          if (next === timing && !(frame.type === 'queue_state' && frame.state === 'running')) return;
          timing = next;
          patch(m => applyTranscriptTiming(m, frame));
        },
        onCompaction: (phase, seq) => {
          flush();
          patch(m => ({ ...m, compacting: phase === 'start', state: 'streaming', lastSeq: seq ?? m.lastSeq }));
        },
        onRetry: (retry, seq) => {
          flush();
          patch(m => ({ ...m, state: 'streaming', lastSeq: seq ?? m.lastSeq, retrying: { ...retry, at: Date.now(), seq: seq ?? m.lastSeq } }));
        },
        onQueueState: (state, seq, held) => {
          if (state === 'running') runningRef.current[session] = lucidId;
          patch((m) => ({
            ...m,
            state: state === 'running' ? 'streaming' : 'queued',
            note: held?.message,
            blockedBy: held?.blockedBy,
            paused: held?.paused,
            waiting: held?.waiting,
            jobWait: held?.jobWait,
            separateTurn: held?.separateTurn,
            lastSeq: seq ?? m.lastSeq,
          }));
        },
        onDelta: (t, seq) => {
          buffered.push({ text: t, seq });
          if (!flushTimer) flushTimer = setTimeout(flush, DELTA_FLUSH_MS);
        },
        onAttachments: (attachments, requestId) => {
          const computerId = useComputerStore.getState().presence?.computer?.id;
          setSessions(prev => ({ ...prev, [session]: (prev[session] ?? []).map(m =>
            m.role === 'user' && m.requestId === requestId
              ? { ...m, attachments: attachments.reduce(withAttachment, m.attachments ?? []), attachmentComputerId: computerId, images: undefined } : m) }));
        },
        onAttachment: (attachment, seq) => {
          flush();
          const computerId = useComputerStore.getState().presence?.computer?.id;
          patch(m => { const r = prep(m); return { ...r, attachments: withAttachment(r.attachments, attachment),
            attachmentComputerId: computerId, state: 'streaming', lastSeq: seq ?? r.lastSeq }; });
        },
        onDecisions: (set, seq) => {
          flush();
          patch(m => { const r = prep(m); return { ...r, decisions: withDecisions(r.decisions, set), state: 'streaming', lastSeq: seq ?? r.lastSeq }; });
        },
        onArtifact: (artifact, seq) => {
          flush();
          patch((m) => {
            const r = prep(m);
            return { ...r, artifacts: withArtifact(r.artifacts, artifact), state: 'streaming',
              ...(seq !== undefined ? { lastSeq: seq } : {}) };
          });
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
        onCodeResult: (diff, branch, mode, movedFrom, seq, checkpointWarning, changes) => {
          flush();
          patch((m) => compactDiff({
            ...prep(m),
            diff,
            ...(changes ? { changes } : {}),
            branch,
            mode,
            movedFrom,
            checkpointWarning,
            state: 'streaming',
            ...(seq !== undefined ? { lastSeq: seq } : {}),
          }));
          if (branch)
            setTurnBranches((prev) =>
              prev[session] === branch ? prev : { ...prev, [session]: branch }
            );
        },
        onSession: (sessionId, seq) => {
          if (!movedOn()) {
            sessionIdsRef.current = { ...sessionIdsRef.current, [session]: sessionId };
            setSessionIds((prev) => ({ ...prev, [session]: sessionId }));
          }
          patch((m) => ({ ...m, lastSeq: seq ?? m.lastSeq }));
        },
        onDone: (full, meta) => {
          flush();
          patch((m) => {
            const r = prep(m);
            const summary = full || r.text;
            // Preserve progress separately from the completed answer. The stream may already
            // end with that answer; a replay must also keep any previously captured progress.
            const isCoding = r.diff !== undefined;
            const log = workingLogText(r.log ?? (isCoding ? r.text : undefined), summary);
            return {
              ...r,
              text: summary,
              log,
              state: 'done',
              lastSeq: meta.seq ?? m.lastSeq,
              approvals: undefined,
              freshStart: meta.freshStart || undefined,
            };
          });
          if (meta.sessionId && !movedOn()) {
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
        onCodingProgress: (progress, seq) => {
          flush();
          patch((m) => ({ ...prep(m), progress, state: 'streaming', note: undefined, lastSeq: seq ?? m.lastSeq }));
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
        onCancelled: (queueAction, seq, at) => {
          flush();
          if (queueAction) {
            setSessions((previous) => {
              const messages = previous[session] ?? [];
              return {
                ...previous,
                [session]: settleQueuedMessage(messages, lucidId, queueAction, at),
              };
            });
          } else patch((m) => ({ ...prep(m), state: 'cancelled', lastSeq: seq ?? m.lastSeq, approvals: undefined }));
          settleTurnRef.current(session, lucidId);
        },
        // A drop/timeout keeps waiting prompts in the queue and partial replies reconnecting;
        // the daemon may still replay either turn.
        onInterrupted: (msg) => {
          flush();
          patch((m) => interruptTurn(m, msg || undefined));
        },
        // The recovery window elapsed — settle the (kept) partial reply as a cut-off answer.
        // A late replay delta can still resume it (see `prep`), so nothing is latched shut.
        onGaveUp: () => {
          flush();
          patch(settleReplyRecovery);
          settleTurnRef.current(session, lucidId);
        },
        // A genuine daemon error — keep any partial text, surface the message as a note.
        onError: (msg, seq, errorCode, failure) => {
          flush();
          patch((m) => ({ ...m, state: 'error', lastSeq: seq ?? m.lastSeq, note: msg, errorCode, failure, approvals: undefined }));
          settleTurnRef.current(session, lucidId);
        },
      };
    },
    []
  );

  const settleTurn = React.useCallback((session: string, lucidId: string) => {
    if (runningRef.current[session] === lucidId) delete runningRef.current[session];
    if (submittedRef.current[session]?.lucidId === lucidId) delete submittedRef.current[session];
  }, []);
  settleTurnRef.current = settleTurn;

  // Hand every message to the computer immediately. The predecessor identifies continuity;
  // the daemon resolves its final provider session when this turn actually starts.
  const runTurn = React.useCallback(
    (session: string, userLabel: string, invoke: TurnInvoke, userImages?: import('@/lib/videoTypes').AttachmentEcho[], handoffContext?: string,
      /** A saved message being sent. Bubbles from an earlier attempt are replaced. */
      saved?: { id: string; context?: DispatchContext }, reply?: CodeReplyDraft) => {
      const userId = `u-${nextStamp()}`;
      const lucidId = `l-${nextStamp()}`;
      const history = (sessionsRef.current[session] ?? []).filter((m) => !saved || m.requestId !== saved.id);
      const boundary = history.findLastIndex((m) => m.role === 'notice');
      const previous = history
        .slice(boundary + 1)
        .findLast(
          (m) =>
            m.role === 'lucid' &&
            !m.observed &&
            m.requestId &&
            ['sending', 'queued', 'streaming', 'interrupted'].includes(m.state ?? '')
        );
      const submitted = submittedRef.current[session]?.requestId;
      const afterRequestId = (submitted !== saved?.id ? submitted : undefined) ?? previous?.requestId;
      const resume = sessionIdsRef.current[session];
      const moving = resume ? undefined : pendingSwitch(history);
      const requestId = invoke(makeCallbacks(session, lucidId), saved?.context ?? {
        resume,
        afterRequestId,
        switchTo: moving ? switchFields(history, moving, !!afterRequestId) : undefined,
      });
      submittedRef.current[session] = { requestId, lucidId };
      setSessions((prev) => {
        const kept = (prev[session] ?? []).filter((m) => m.requestId !== requestId);
        return {
          ...prev,
          [session]: [
            ...kept,
            {
              id: userId,
              role: 'user',
              text: userLabel,
              requestId,
              ...(reply ? { replyTo: reply.source, codeReply: reply } : {}),
              ...(handoffContext ? { handoffContext } : {}),
              ...(userImages?.length ? { images: userImages } : {}),
            },
            createSendingTurn(lucidId, requestId, kept),
          ],
        };
      });
      setCloseCode(null);
      return requestId;
    },
    [makeCallbacks]
  );

  /** Take back the bubbles of a message the computer never received. */
  const discardTurn = React.useCallback((session: string, requestId: string) => {
    if (submittedRef.current[session]?.requestId === requestId) delete submittedRef.current[session];
    const without = (all: Record<string, AskMessage[]>) =>
      all[session]
        ? { ...all, [session]: all[session].filter((m) => m.requestId !== requestId) }
        : all;
    sessionsRef.current = without(sessionsRef.current);
    setSessions(without);
  }, []);

  // Read already-produced output, including partially received replies. A failed settled read
  // gets one attempt per foreground/connection; workspace head refresh continues independently.
  const outboxLoaded = useOutboxStore((s) => s.hydrated);
  const mainRecovery = React.useCallback((repoId: string, client: LucidRoomClient) => {
    const context = checkoutContextsRef.current[repoId];
    if (!context) return;
    const version = mainVersions.current.get(repoId);
    return {
      computerId: context.computerId, repoId, mode: 'in-place' as const,
      current: () => clientRef.current === client && !mainClearing.current.has(repoId) &&
        mainVersions.current.get(repoId) === version &&
        checkoutContextsRef.current[repoId]?.computerId === context.computerId &&
        checkoutContextsRef.current[repoId]?.revision === context.revision,
    };
  }, []);
  const syncInflightTurns = React.useCallback((onlyMissing = false) => {
    const client = clientRef.current;
    if (!client) return;
    const now = Date.now();
    for (const [session, msgs] of Object.entries(sessionsRef.current)) {
      const recovery = session === CHAT_SESSION ? undefined : mainRecovery(session, client);
      if (session !== CHAT_SESSION && (!recovery || recovery.computerId !== client.getComputerPresence()?.computer?.id)) continue;
      for (const m of msgs) {
        if (m.observed) continue;
        // A saved message is the outbox's to resend until the computer confirms it.
        if (m.role !== 'lucid' || !m.requestId || isSaved(m.requestId)) continue;
        if (onlyMissing && client.hasSubscription(m.requestId)) continue;
        if (!needsReplyRecovery(m, now)) continue;
        const hasBody = hasTurnBody(m);
        if (!['sending', 'queued', 'streaming', 'interrupted'].includes(m.state ?? '')) {
          const key = JSON.stringify([recovery?.computerId, session, m.requestId]);
          if (healedOnce.current.has(key)) continue;
          healedOnce.current.add(key);
        }
        const sinceSeq = m.lastSeq ?? 0;
        // sinceSeq 0 with existing body = a pre-lastSeq orphan → wipe-then-rebuild from seq 1;
        // sinceSeq > 0 = append the gap cleanly. (The client also refuses to lower an in-memory
        // high-water, so a same-session pull from a stale sinceSeq can't double a live delta.)
        client.pull(
          m.requestId,
          sinceSeq,
          makeCallbacks(session, m.id, { resetOnFirstFrame: sinceSeq === 0 && hasBody }),
          recovery
        );
      }
    }
  }, [mainRecovery, makeCallbacks]);
  syncInflightTurnsRef.current = syncInflightTurns;

  // Drive recovery once the socket is open AND the Mac's daemon is present in the room (a pull
  // only lands if the daemon is there to serve it). Fires on the first post-hydrate open
  // (relaunch orphans), on a reconnect (same-session drop → turns were marked interrupted), and
  // when the daemon re-joins after being offline (presence flips true). `client.pull` dedups a
  // pull already in flight, so re-firing is a safe retry.
  React.useEffect(() => {
    if (hydrated && outboxLoaded && status === 'open' && daemonConnected) {
      healedOnce.current.clear();
      syncInflightTurns();
    }
  }, [hydrated, outboxLoaded, status, daemonConnected, syncInflightTurns]);
  React.useEffect(() => {
    if (hydrated && outboxLoaded && status === 'open' && daemonConnected) syncInflightTurns(true);
  }, [receiptKey, checkoutContexts, hydrated, outboxLoaded, status, daemonConnected, syncInflightTurns]);
  // A bubble showing a turn as running with nothing subscribed to it has no trigger left to
  // wait for, so look again every minute. Subscribed turns are the room client's own watchdog.
  React.useEffect(() => {
    if (!hydrated || status !== 'open' || !daemonConnected) return;
    const timer = setInterval(() => syncInflightTurnsRef.current(true), 60_000);
    return () => clearInterval(timer);
  }, [hydrated, status, daemonConnected]);

  // The Lucid pod: ask the general Chat session, resuming its prior Claude session so
  // the thread has memory (continuity). In voice mode (#292) the SENT message carries a
  // "reply will be read aloud, keep it short" nudge while the transcript bubble shows only
  // the user's plain words — the display label and the sent text are already separate here.
  // The provider this conversation's next turn goes to: its session's, or the one a pending
  // "Continue with…" switch moves it to. Read from refs so a switch made in the same tap counts.
  const providerFor = React.useCallback(
    (session: string) =>
      sessionProvider(sessionIdsRef.current[session]) ??
      pendingSwitch(sessionsRef.current[session] ?? [])?.to,
    []
  );

  const ask = React.useCallback(
    (prompt: string, options?: { spoken?: boolean; images?: ComposerImage[]; context?: string }) => {
      const client = clientRef.current;
      const p = prompt.trim();
      const { wire, echo } = splitImages(options?.images);
      if (!client || (!p && !wire)) return;
      const available = client.availability('ask', providerFor(CHAT_SESSION));
      if (!available.canSend) {
        restoreRejectedDraft('chat', { text: p, images: options?.images }, accountId);
        // The Lucid pill says why in place. Other callers have nowhere else to show it.
        if (!options?.spoken)
          Alert.alert(
            available.title,
            `${available.detail} Your message is saved as an editable draft in Connect a computer.`
          );
        return;
      }
      // Image-only turns display an empty bubble (just the photos) but send a caption so the
      // wire's non-empty-prompt rule holds and Lucid has something to answer.
      const toSend = [options?.context, p || IMAGE_ONLY_ASK_PROMPT].filter(Boolean).join('\n\n');
      const sent = options?.spoken ? withSpokenReplyNudge(toSend) : toSend;
      // `resume` arrives from the dispatcher, and the client is re-read there too — a turn can
      // sit queued across a reconnect, and the client it was typed against may be long gone.
      return runTurn(
        CHAT_SESSION,
        p,
        (cb, { resume, afterRequestId, switchTo }) =>
          clientRef.current!.ask(
            sent,
            {
              ...cb,
              onError: (message, seq, code) => {
                if (code !== 'interrupted_unknown') restoreRejectedDraft('chat', { text: p, images: options?.images }, accountId);
                cb.onError(message, seq, code);
              },
            },
            resume,
            wire,
            afterRequestId,
            switchTo
          ),
        echo,
        options?.context
      );
    },
    [runTurn, accountId, providerFor]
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

  // Main checkout messages the computer has not confirmed. `attemptRef` is filled in below,
  // once the checkout preparation it needs exists.
  const attemptRef = React.useRef<(item: OutboxItem) => Promise<Attempt>>(null);
  const outbox = useOutbox('code:', hydrated, {
    provider: (item) => item.sent?.switchTo?.provider ?? providerFor(item.key.slice(5)),
    attempt: (item) => attemptRef.current!(item),
  });

  // The outbox owns the request ID and the captured conversation throughout delivery.
  const dispatchCode = React.useCallback(
    (repoId: string, text: string, expectedBranch: string | undefined, images: ComposerImage[] | undefined,
      saved: { item: OutboxItem; settle: (attempt: Attempt) => void; mode?: WorkspaceMode }) => {
      const { item, settle } = saved;
      const reply = item.codeReply;
      const { wire, echo } = splitImages(images);
      const sent = item.sent;
      const mode: WorkspaceMode = reply ? 'in-place' : sent?.mode ?? saved.mode ?? modeFor(repoId);
      const branch = sent ? sent.expectedBranch : expectedBranch;
      const client = clientRef.current;
      const currentRevision = () => mode === 'in-place' ? checkoutContextsRef.current[repoId]?.revision : '0';
      const revision = currentRevision();
      if (!client || !savedCodeScope(item, client)() ||
          useOutboxStore.getState().account !== accountId || revision === undefined) {
        settle({ state: 'waiting', note: 'Checking the original conversation…' });
        return;
      }
      if (item.revision !== undefined && item.revision !== revision) {
        settle({ state: 'failed', note: 'This conversation changed. Your message is saved for review.' });
        return;
      }
      runTurn(repoId, text, (cb, context) => {
        const request = makeMobileCodeRequest({
          ...context, id: item.id, repoId, prompt: text || IMAGE_ONLY_CODE_PROMPT,
          mode, expectedBranch: branch, images: wire, reply,
          revision: client.getComputerPresence()?.runtime?.features.includes('durable-delivery') ? revision : undefined,
        });
        return dispatchSavedCode({
          item, client, request, context: { ...context, mode, expectedBranch: branch },
          revision, currentRevision, settle,
          callbacks: {
            ...cb,
            onError: (message, seq, code, failure) => {
              if (code !== 'interrupted_unknown')
                restoreRejectedDraft(`code:${repoId}`, { text, images, codeReply: reply }, accountId);
              refreshRepos();
              cb.onError(message, seq, code, failure);
            },
          },
          discard: () => { discardTurn(repoId, item.id); refreshRepos(); },
        });
      }, echo, undefined, { id: item.id, context: sent }, reply);
    },
    [runTurn, modeFor, refreshRepos, discardTurn, accountId]
  );

  // The Code tab: code in `repoId`, resuming that repo's prior Claude session, in the
  // workspace that repo is set to (#121). `expectedBranch` is what the caller last showed
  // the user, so the daemon can refuse a turn aimed at a branch that has since moved.
  // `later` says why the composer could not finish the attachments now.
  const code = React.useCallback(
    async (repoId: string, prompt: string, expectedBranch?: string, images?: ComposerImage[], later?: string, reply?: CodeReplyDraft) => {
      const client = clientRef.current;
      const p = prompt.trim();
      if (!client || (!p && !images?.length) || !repoId) return false as const;
      if (!accountId || useOutboxStore.getState().account !== accountId) return false;
      if (mainClearing.current.has(repoId)) {
        restoreRejectedDraft(`code:${repoId}`, { text: p, images, codeReply: reply }, accountId);
        Alert.alert('Clearing conversation', 'Wait for the computer to confirm before sending.');
        return false as const;
      }
      const available = client.availability('code', providerFor(repoId));
      const computerId = useComputerStore.getState().presence?.computer?.id;
      const checkout = checkoutContextsRef.current[repoId];
      const problem = codeReplyProblem(reply, accountId && computerId && checkout?.computerId === computerId
        ? { account: accountId, computer: computerId, repoId, revision: checkout.revision } : undefined, p,
        client.availability('message-replies', undefined, true).canSend);
      if (problem) {
        restoreRejectedDraft(`code:${repoId}`, { text: p, images, codeReply: reply }, accountId);
        Alert.alert('Reply unavailable', problem);
        return false;
      }
      const item: OutboxItem | undefined = computerId
        ? { id: uuidv7(), key: `code:${repoId}`, computerId, revision: checkout?.computerId === computerId ? checkout?.revision : undefined, text: p, images, codeReply: reply, branch: expectedBranch, createdAt: Date.now() }
        : undefined;
      if (item && (later || queuesFor(available) || outbox.holds(item.key))) {
        await useOutboxStore.getState().add({ ...item, note: later });
        return item.id;
      }
      if (!available.canSend) {
        restoreRejectedDraft(`code:${repoId}`, { text: p, images, codeReply: reply }, accountId);
        Alert.alert(available.title, available.detail);
        return false as const;
      }
      if (!item) return false;
      await outbox.submit(item, () => new Promise((settle) => dispatchCode(repoId, p, expectedBranch, images, { item, settle })));
      return item.id;
    },
    [dispatchCode, accountId, providerFor, outbox]
  );

  // Re-send the prompt behind a settled turn (the Resend affordance on a cut-off reply, shown
  // once recovery has given up). The prompt is the user message immediately before this reply
  // in its session; route it back through the same surface — Chat, or the repo's coding session.
  const resend = React.useCallback(
    (session: string, lucidId: string) => {
      const msgs = sessionsRef.current[session] ?? [];
      const idx = msgs.findIndex((m) => m.id === lucidId);
      if (idx < 1 || !canResendTurn(msgs[idx])) return;
      const userMessage = (msgs[idx]?.requestId && msgs.find(m => m.role === 'user' && m.requestId === msgs[idx]?.requestId)) || msgs
        .slice(0, idx)
        .reverse()
        .find((m) => m.role === 'user');
      const prompt = userMessage?.text;
      const checkout = checkoutContextsRef.current[session];
      const source = userMessage?.replyTo;
      const reply = userMessage?.codeReply ?? (source && accountId && checkout ? {
        source, messageId: source.messageId, excerpt: '', role: source.kind === 'reply' ? 'assistant' as const : 'user' as const,
        scope: { account: accountId, computer: checkout.computerId, repoId: session, revision: checkout.revision },
      } : undefined);
      if (source && !reply) {
        Alert.alert('Reply unavailable', 'Reconnect to the original conversation before retrying.');
        return;
      }
      if (reply && userMessage?.attachments?.length && !userMessage.images?.length) {
        Alert.alert('Attachments unavailable for retry', 'Select Reply again and reattach the files before sending.');
        return;
      }
      if (userMessage?.images?.some(image => reply || image.video || image.file)) {
        void restoreVideoDraft(`code:${session}`, prompt ?? '', userMessage.images, reply);
        return;
      }
      if (!prompt) return;
      // Retire this reply's Resend affordance the instant we retry, so it can't be tapped again to
      // spawn duplicate turns (it otherwise stays 'incomplete'/'error' forever and keeps the button).
      setSessions((prev) => ({
        ...prev,
        [session]: (prev[session] ?? []).map((m) =>
          m.id === lucidId ? { ...m, resent: true } : m
        ),
      }));
      if (session === CHAT_SESSION) return ask(prompt, { context: userMessage?.handoffContext });
      else void code(session, prompt, undefined, undefined, undefined, reply).catch(error => {
        Alert.alert('Could not send', error instanceof Error ? error.message : 'Try again.');
        setSessions(prev => ({ ...prev, [session]: (prev[session] ?? []).map(m => m.id === lucidId ? { ...m, resent: false } : m) }));
      });
    },
    [ask, code, accountId]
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
  // Prefer the computer's running receipt, falling back to the latest local active turn after
  // a relaunch. Queued turns behind it are untouched; stopping does not abandon waiting prompts.
  const stop = React.useCallback(
    (session: string, requestId?: string) => {
      const client = clientRef.current;
      if (!client) return;
      // A restored/reconnecting turn may have no runningRef until the next queue receipt.
      const messages = sessionsRef.current[session] ?? [];
      const running = requestId
        ? messages.find((message) => message.requestId === requestId && !message.observed)
        : stoppableTurn(messages, runningRef.current[session]);
      if (!running?.requestId) return;
      const sinceSeq = running.lastSeq ?? 0;
      const recovery = session === CHAT_SESSION ? undefined : mainRecovery(session, client);
      if (session !== CHAT_SESSION && (!recovery || recovery.computerId !== client.getComputerPresence()?.computer?.id)) return;
      const hasBody = !!running.text || !!running.tools?.length || !!running.artifacts?.length || !!running.decisions?.length;
      client.stop(running.requestId, {
        sinceSeq,
        cb: makeCallbacks(session, running.id, { resetOnFirstFrame: sinceSeq === 0 && hasBody }),
        code: recovery,
      });
    },
    [mainRecovery, makeCallbacks]
  );

  const dropQueued = React.useCallback(async (session: string, lucidId: string) => {
    const message = sessionsRef.current[session]?.find((m) => m.id === lucidId);
    const client = clientRef.current;
    if (!client || !message?.requestId || message.state !== 'queued')
      throw new Error('This message is no longer queued or your computer is disconnected.');
    await client.controlQueued(message.requestId, 'cancel');
  }, []);

  const queuedTurns = React.useCallback(
    (session: string) =>
      (sessionsRef.current[session] ?? []).flatMap((message, i, messages) =>
        message.state === 'queued'
          ? [{ lucidId: message.id, prompt: messages[i - 1]?.text ?? '' }]
          : []
      ),
    []
  );

  // Close a coding session: drop its transcript + resume handle. If it was the repo
  // on screen, fall back to another open coding session; if none remain, go to null so
  // the repo wheel takes over. The in-flight turn, if any, finishes on the Mac untouched.
  const closeSession = React.useCallback((key: string) => {
    const computer = useComputerStore.getState();
    const computerId = computer.presence?.computer?.id;
    if (computerId && computer.account === accountId) setClosedDesktopRepos(previous => ({
      ...previous, [computerId]: [...new Set([...(previous[computerId] ?? []), key])],
    }));
    setActiveRepo((cur) => {
      if (cur !== key) return cur;
      // Fall back to the neighbouring open tab; null (→ wheel) when it was the last.
      const rest = openReposRef.current.filter((k) => k !== key);
      return rest.length ? rest[rest.length - 1]! : null;
    });
    // Closing the view does not cancel messages already accepted by the computer.
    delete submittedRef.current[key];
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
  }, [accountId]);

  // A fresh thread drops local continuity. Already accepted work keeps its daemon-owned
  // dependencies and finishes before later work in the same checkout.
  const forgetThread = React.useCallback((key: string) => {
    delete submittedRef.current[key];
    const { [key]: _ended, ...remaining } = sessionIdsRef.current;
    sessionIdsRef.current = remaining;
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
    async (key: string) => {
      if (mainClearing.current.has(key)) return;
      if ((sessionsRef.current[key] ?? []).some((message) => ['sending', 'queued', 'streaming', 'interrupted'].includes(message.state ?? ''))) {
        Alert.alert('Conversation is busy', 'Finish or stop active and queued messages before clearing it.');
        return;
      }
      mainClearing.current.add(key);
      mainPages.clear(historyKey(accountId, useComputerStore.getState().presence?.computer?.id, key));
      mainVersions.current.set(key, (mainVersions.current.get(key) ?? 0) + 1);
      try {
        const client = clientRef.current;
        const presence = useComputerStore.getState().presence;
        if (key && modeFor(key) === 'in-place') {
          const computerId = presence?.computer?.id;
          if (!client?.availability('checkout-history').canSend || !computerId) throw new Error('Reconnect to an updated computer to clear this conversation.');
          const current = await client.workspaces({ action: 'history', checkout: true, repoId: key });
          const result = await client.workspaces({ action: 'clear-history', checkout: true, repoId: key, revision: current.checkout!.revision });
          if (client !== clientRef.current || computerId !== useComputerStore.getState().presence?.computer?.id) return;
          const context = { computerId, revision: result.checkout!.revision };
          checkoutContextsRef.current = { ...checkoutContextsRef.current, [key]: context };
          setCheckoutContexts(checkoutContextsRef.current);
        }
        forgetThread(key);
        sessionsRef.current = { ...sessionsRef.current, [key]: [] };
        setSessions((prev) => ({ ...prev, [key]: [] }));
      } catch (error) {
        Alert.alert('Could not clear conversation', (error as Error).message);
      } finally { mainClearing.current.delete(key); }
    },
    [forgetThread, modeFor, mainPages, accountId]
  );

  /**
   * Carry this conversation on with the other provider, usually because its own has run out of
   * allowance. Sessions can't move between providers, so this ends the current one and leaves a
   * notice; the next turn starts on `to` and carries the conversation so far (providerHandoff).
   * A reply that just failed is sent again straight away, so one tap gets the answer.
   */
  const continueWith = React.useCallback(
    (key: string, to: ComputerProvider, options?: { retry?: boolean }) => {
      const msgs = sessionsRef.current[key] ?? [];
      if (msgs.some((m) => m.role === 'lucid' && ['sending', 'queued', 'streaming', 'interrupted'].includes(m.state ?? ''))) return;
      // A second tap before the first switch has a session of its own changes nothing.
      if (!sessionIdsRef.current[key] && pendingSwitch(msgs)?.to === to) return;
      const from = sessionProvider(sessionIdsRef.current[key]) ?? otherProvider(to);
      const last = msgs.findLast((m) => m.role === 'lucid');
      const retry =
        options?.retry !== false && last && !last.resent && (last.state === 'error' || last.state === 'incomplete') ? last : undefined;
      const notice: AskMessage = {
        id: `n-${nextStamp()}`,
        role: 'notice',
        text: msgs.length
          ? `Continuing with ${PROVIDER_NAMES[to]}. It gets the conversation above with the next message.`
          : `Using ${PROVIDER_NAMES[to]} for this conversation.`,
        handoff: { to, from },
      };
      forgetThread(key);
      // The refs normally catch up on the next render. The retry below sends in this same tap, so
      // it has to already see the notice and no old session.
      const { [key]: _ended, ...sessionIdsLeft } = sessionIdsRef.current;
      sessionIdsRef.current = sessionIdsLeft;
      sessionsRef.current = { ...sessionsRef.current, [key]: [...msgs, notice] };
      setSessions((prev) => ({ ...prev, [key]: [...(prev[key] ?? []), notice] }));
      if (retry) return resend(key, retry.id);
    },
    [forgetThread, resend]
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

  const steer = React.useCallback(async (session: string, text: string, expectedTurnId?: string): Promise<void> => {
    const active = stoppableTurn(sessionsRef.current[session] ?? []);
    const client = clientRef.current;
    if (!client || !active?.requestId || (expectedTurnId && active.requestId !== expectedTurnId)) throw new Error('There is no active turn to influence. Your draft is kept.');
    const requestId = await client.steer(active.requestId, text);
    setSessions(previous => ({ ...previous, [session]: [
      ...(previous[session] ?? []),
      ...((previous[session] ?? []).some(message => message.requestId === requestId) ? [] :
        [anchorSteering({ id: `u-${nextStamp()}`, requestId, role: 'user', text }, active)]),
    ] }));
  }, []);

  const steerQueued = React.useCallback(async (session: string, lucidId: string): Promise<void> => {
    if (steeringRef.current.has(session)) return;
    const messages = sessionsRef.current[session] ?? [];
    const queued = messages.find((m) => m.id === lucidId && m.state === 'queued');
    const active = messages.findLast(
      (m) => m.role === 'lucid' && !m.observed && m.state === 'streaming'
    );
    const client = clientRef.current;
    if (!client || !queued?.requestId || !active?.requestId)
      throw new Error('There is no active turn to influence.');
    steeringRef.current.add(session);
    try {
      await client.controlQueued(queued.requestId, 'steer', active.requestId);
    } finally {
      steeringRef.current.delete(session);
    }
  }, []);

  const refreshMainHistory = React.useCallback(async (repoId: string, initialCache?: AskMessage[], invalidated = false) => {
    const client = clientRef.current;
    const computerId = useComputerStore.getState().presence?.computer?.id;
    if (!client || !computerId || mainClearing.current.has(repoId)) return;
    const onLan = client.readsOnLanOnly();
    if (!onLan && !client.availability('checkout-history', undefined, true).canSend) return;
    const key = historyKey(accountId, computerId, repoId);
    const version = mainVersions.current.get(repoId) ?? 0;
    const inScope = () => {
      const computer = useComputerStore.getState();
      return computer.account === accountId && computerId === computer.presence?.computer?.id &&
        client === clientRef.current && version === (mainVersions.current.get(repoId) ?? 0) && !mainClearing.current.has(repoId);
    };
    return mainLoads.current.run(key, async () => {
      if (!inScope()) return;
      // Opening a checkout goes through the relay. A LAN read takes it as it is.
      const command = { action: 'history' as const, checkout: true, repoId, ...(onLan ? {} : { open: true }) };
      const cached = initialCache ?? sessionsRef.current[repoId] ?? [];
      const head = await readCheckoutHead({ command, fetch: command => client.workspaces(command), active: inScope,
        canImport: () => client.availability('workspaces').canSend, computerId,
        context: checkoutContextsRef.current[repoId], cached, resume: sessionIdsRef.current[repoId],
        preserve: async context => {
          if (!inScope()) return;
          // A page captured before migration must never restore the old import intent.
          mainPages.clear(key);
          checkoutContextsRef.current = { ...checkoutContextsRef.current, [repoId]: context };
          setCheckoutContexts(checkoutContextsRef.current);
          await persistRef.current(checkoutContextsRef.current);
          const saved = await loadSessions(accountId ?? '');
          if (JSON.stringify(saved?.checkoutContexts?.[repoId]) !== JSON.stringify(context))
            throw new Error('Could not preserve the pending history import. Your local history is kept.');
        },
      });
      if (!head || !inScope()) return;
      const { snapshot } = head;
      mainPages.update(key, snapshot, async command => {
        if (!client.availability('checkout-history', undefined, true).canSend) throw new Error('Computer unavailable');
        return client.workspaces(command);
      }, command, (page, retained) => {
        if (!inScope()) return false;
        const pageContext = checkoutContextsRef.current[repoId];
        const messages = checkoutMessages(page, sessionsRef.current[repoId] ?? cached, pageContext, computerId, retained);
        const resume = pendingSwitch(messages) ? undefined : page.checkout?.resume;
        const nextContext = { ...head.context, revision: page.checkout!.revision };
        checkoutContextsRef.current = { ...checkoutContextsRef.current, [repoId]: nextContext };
        setCheckoutContexts(checkoutContextsRef.current);
        setSessions((current) => {
          if (!inScope()) return current;
          const updated = { ...current, [repoId]: checkoutMessages(page, current[repoId] ?? cached, pageContext, computerId, retained) };
          sessionsRef.current = updated;
          return updated;
        });
        const ids = { ...sessionIdsRef.current };
        if (resume) ids[repoId] = resume; else delete ids[repoId];
        sessionIdsRef.current = ids;
        setSessionIds(ids);
      }, inScope);
    }, invalidated);
  }, [accountId, mainPages]);
  React.useEffect(() => () => mainPages.clear(), [mainPages]);

  const historyComputer = useComputerStore(s => s.presence?.computer?.id);
  const canReadHistory = useComputerStore(s => computerAvailability(
    s.presence && { ...s.presence, readOnly: false },
    s.status === 'open' ? 'online' : s.status === 'idle' ? 'checking' : 'offline',
    'checkout-history',
  ).canSend);
  const resumeQueued = React.useCallback(async (session: string, lucidId: string): Promise<void> => {
    const message = sessionsRef.current[session]?.find((m) => m.id === lucidId && m.state === 'queued');
    const client = clientRef.current;
    if (!client || !message?.requestId)
      throw new Error('This message is no longer queued or your computer is disconnected.');
    await client.controlQueued(message.requestId, 'resume');
    await refreshMainHistory(session).catch(() => {});
  }, [refreshMainHistory]);

  const historyRefresh = useConversationRefresh(hydrated && viewing && modeFor(viewing) === 'in-place'
    ? historyKey(accountId, historyComputer, viewing) : null, canReadHistory || readsOnLanOnly,
  React.useCallback(async () => { if (viewing) await refreshMainHistory(viewing); }, [viewing, refreshMainHistory]));

  React.useEffect(() => clientRef.current?.subscribeCodeHistory(scope => {
    if (scope.repoId && !scope.workerId && scope.mode === 'in-place')
      void refreshMainHistory(scope.repoId, undefined, true).catch(() => {});
  }), [status, refreshMainHistory]);

  const prepareMainCheckout = React.useCallback(async (repoId: string, canContinue: () => boolean = () => true) => {
    if (!canContinue()) return;
    if (modeFor(repoId) === 'in-place') return refreshMainHistory(repoId);
    const messages = sessionsRef.current[repoId] ?? [];
    if (messages.some((m) => ['sending', 'queued', 'streaming', 'interrupted'].includes(m.state ?? '')))
      throw new Error('Wait for this checkout conversation to finish before switching to Main.');
    const resume = sessionIdsRef.current[repoId];
    if (resume || messages.length) {
      const client = clientRef.current;
      const paired = client?.codeDeliveryScope().computer;
      if (!client) throw new Error('Reconnect to preserve this workspace conversation.');
      await client.workspaces({ action: 'import', repoId, title: 'Previous workspace',
        legacy: { messages: messages.map((m) => ({ ...m })), resume, sessionCheckout: true } });
      if (client !== clientRef.current || client.codeDeliveryScope().computer !== paired || !canContinue()) return;
      forgetThread(repoId);
      const notice: AskMessage = {
        id: `n-${nextStamp()}`, role: 'notice',
        text: 'Your previous workspace conversation is preserved under Workers. This is a new conversation in Main checkout.',
      };
      sessionsRef.current = { ...sessionsRef.current, [repoId]: [notice] };
      setSessions((current) => ({ ...current, [repoId]: [notice] }));
    }
    setModes((current) => ({ ...current, [repoId]: 'in-place' }));
    await refreshMainHistory(repoId, sessionsRef.current[repoId] ?? []);
  }, [modeFor, forgetThread, refreshMainHistory]);

  attemptRef.current = async (item) => {
    const repoId = item.key.slice(5);
    if (mainClearing.current.has(repoId)) return { state: 'waiting', note: 'Clearing the conversation…' };
    if (repos.find((r) => r.id === repoId)?.allowInPlace === false)
      return { state: 'failed', note: 'This computer only allows work in worktrees.' };
    const client = clientRef.current;
    if (!client) return { state: 'waiting' };
    const current = savedCodeScope(item, client);
    if (!current()) return { state: 'waiting' };
    await prepareMainCheckout(repoId, current);
    if (!current()) return { state: 'waiting' };
    const checkout = checkoutContextsRef.current[repoId];
    const replyProblem = codeReplyProblem(item.codeReply, accountId && checkout && checkout.computerId === item.computerId
      ? { account: accountId, computer: item.computerId, repoId, revision: checkout.revision } : undefined,
      item.text, true);
    if (replyProblem) return { state: 'failed', note: replyProblem };
    const images = item.sent?.wire ? item.images : await uploadSaved(item);
    const latest = useOutboxStore.getState().items.find((saved) => saved.id === item.id);
    if (!latest || !current() || checkoutContextsRef.current[repoId]?.revision !== checkout?.revision) return { state: 'waiting' };
    // Preparing leaves this repository in Main checkout, which this render's `modeFor` predates.
    return new Promise((settle) =>
      dispatchCode(repoId, latest.text, latest.branch, images, { item: latest, settle, mode: 'in-place' }));
  };

  // For rendering: the provider a conversation's next turn goes to (see `providerFor`).
  const providerOf = React.useCallback(
    (key: string) => sessionProvider(sessionIds[key]) ?? pendingSwitch(sessions[key] ?? [])?.to,
    [sessionIds, sessions]
  );

  // A fresh object literal here would re-render every `useLucid()` consumer on every streamed
  // token — including the chat tab you aren't looking at, which stays mounted. The callbacks
  // below are already useCallback-stable, so only real state changes propagate.
  return React.useMemo(
    () => ({
      sessions,
      checkoutContexts,
      mainPages,
      historyRefresh,
      sessionIds,
      status,
      closeCode,
      yielded,
      daemonConnected,
      machine,
      repos,
      refreshRepos,
      prs,
      refreshPrs,
      modes,
      modeFor,
      setRepoMode,
      prepareMainCheckout,
      turnBranches,
      activeRepo,
      setActiveRepo,
      focusNonce,
      openRepos,
      closedDesktopRepos: historyComputer ? closedDesktopRepos[historyComputer] : undefined,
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
      steer,
      steerQueued,
      resumeQueued,
      dropQueued,
      queuedTurns,
      closeSession,
      clearSession,
      continueWith,
      providerOf,
      cloneRepo,
      getSnapshot,
      getCodeConnection,
      getDiagLog,
      getLedger,
      sendIncident,
    }),
    [
      sessions,
      checkoutContexts,
      mainPages,
      historyRefresh,
      sessionIds,
      status,
      closeCode,
      yielded,
      daemonConnected,
      machine,
      repos,
      refreshRepos,
      prs,
      refreshPrs,
      modes,
      modeFor,
      setRepoMode,
      prepareMainCheckout,
      turnBranches,
      activeRepo,
      focusNonce,
      openRepos,
      closedDesktopRepos,
      historyComputer,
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
      steer,
      steerQueued,
      resumeQueued,
      dropQueued,
      queuedTurns,
      closeSession,
      clearSession,
      continueWith,
      providerOf,
      cloneRepo,
      getSnapshot,
      getCodeConnection,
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
  return <LucidContext.Provider value={value}><ComputerUpdateProvider><ProjectCaptureProvider>{children}</ProjectCaptureProvider></ComputerUpdateProvider></LucidContext.Provider>;
}

export function useLucid(): LucidValue {
  const v = React.useContext(LucidContext);
  if (!v) throw new Error('useLucid must be used within a LucidProvider');
  return v;
}

export { EMPTY as EMPTY_MESSAGES };
