import { hasSavedReplyOutcome, hasTurnBody, needsReplyRecovery, prepareTurnReplay, settleReplyRecovery } from '@/lib/turnRecovery';
import { reconcileWorktrees, type WorktreeNotice } from '@/lib/worktree-sync';
import type { WorkspaceSnapshot, WorktreeOperation } from '@lucidity/shared';
import { attachmentEcho } from '@/lib/attachmentPayload';
import { router } from 'expo-router';
import { showWorktreeRestoredToast } from '@/lib/worktreeRestoreToast';
import { useToastStore } from '@/stores/toastStore';
import { restoreVideoDraft } from '@/lib/videoDraft';
import { compactDiff, compactDiffs } from '@/lib/diffChanges';
import { useAuth } from '@clerk/clerk-expo';
import { pendingSwitch, switchFields, PROVIDER_NAMES, otherProvider } from '@/lib/providerHandoff';
import { applyTurnTiming, computerAvailability, sessionProvider, withArtifact, withAttachment, withDecisions, type ComputerProvider } from '@lucidity/shared';
import { useWorktreeAttentionStore } from '@/stores/worktreeAttentionStore';
import { workerNeedsAttention, workerReceipt } from '@/lib/workerAttention';
import { anchorSteering, applyTranscriptTiming, settleQueuedMessage, appendTurnDeltas, canResendTurn, createSendingTurn, interruptTurn, stoppableTurn } from '@/lib/chat-transcript';
import { useComputerStore } from '@/stores/computerStore';
import {
  useComputerDraftStore,
  restoreRejectedDraft,
} from '@/stores/computerDraftStore';
import { Alert, AppState } from 'react-native';
import * as React from 'react';
import { uuidv7 } from 'uuidv7';
import type {
  WorkerStatus,
} from '@lucidity/shared';
import { useReadsOnLanOnly } from './useReadsOnLanOnly';
import { getSharedRoomClient, makeMobileCodeRequest, type AskCallbacks, type LucidRoomClient } from '@/lib/roomClient';
import { codeReplyProblem, type CodeReplyDraft } from '@/lib/codeMessageReply';
import type { Attempt, OutboxItem } from '@/lib/outbox';
import { useOutboxStore, isSaved } from '@/stores/outboxStore';
import { useOutbox, uploadSaved, queuesFor, dispatchSavedCode, savedCodeScope } from '@/hooks/useOutbox';
import { canTryCodeLan } from '@/lib/savedCodeDelivery';
import { setupWorktree, workspaceLane } from '@/lib/worktree-setup';
import { selectionKey, selectedWorktree } from '@/lib/worktree-selection';
import type { ComposerImage } from '@/lib/imageAttachments';
import { workerHistory } from '@/lib/workerHistory';
import { HistoryPages } from '@lucidity/shared';
import { historyKey } from '@/lib/historyPages';
import { HistoryReads } from '@/lib/historyReads';
import { useConversationRefresh } from './useConversationRefresh';
import { useWorkspaceRestore } from './useWorkspaceRestore';
import { healLanes } from '@/lib/worktreeHeal';
import { workingLogText } from '@/lib/workingLog';
import { loadWorktrees, saveWorktrees } from '@/lib/worktreeStore';
import type { AskMessage } from '@/hooks/useLucidAsk';

export type WorktreesPhase = 'idle' | 'running' | 'done' | 'error';

export interface WorkerLane {
  lifecycle?: WorktreeOperation;
  workerId: string;
  archived?: boolean;
  registered?: boolean;
  setupState?: import('@lucidity/shared').WorkerWorkspace['state'];
  /** The repository's setup command on a ready worktree: still running, or it failed (output in `detail`). */
  setup?: import('@lucidity/shared').WorkerWorkspace['setup'];
  computerId?: string;
  /** The repo this worker runs on. Lanes for every repo share one state, so the board and
   *  attention counts filter on this — without it a repo's cards leak onto every other repo. */
  repoId: string;
  title: string;
  shortName?: string;
  brief: string;
  overview?: import('@lucidity/shared').ConversationOverview;
  status: WorkerStatus;
  detail?: string;
  diffStat?: { added: number; removed: number; files: number };
  /** The worker's own chat, built exactly like the single-agent chat (useLucidAsk) so it renders
   *  through the same ChatSurface: the brief as the opening user turn, then a streaming lucid turn
   *  per run — deltas append to the last lucid message, tools anchor to it, the result carries the
   *  diff. */
  messages: AskMessage[];
  diff?: string;
  branch?: string;
  /** The worker's Claude session id, so a follow-up chat turn continues its conversation. */
  resume?: string;
  /** Most recent completed run opened on this device. */
  readThrough?: string;
  /** A chat turn to this worker is in flight. */
  sending?: boolean;
  /** The in-flight chat turn's request id, so it can be stopped. */
  turnId?: string;
  /** This worker's own PR once delivered (per-feature delivery); `prError` if it couldn't open. */
  prUrl?: string;
  prError?: string;
}

export interface WorktreesState {
  workspaceNotices?: { key: string; computerId: string; notice: WorktreeNotice }[];
  desktopNavigation?: { computerId: string; openRepos: string[] };
  phase: WorktreesPhase;
  selectedWorktrees?: Record<string, string | null>;
  repoId?: string;
  workers: Record<string, WorkerLane>;
  result?: { delivered: number; total: number };
  error?: string;
}

const INITIAL: WorktreesState = {
  phase: 'idle',
  workers: {},
};

export function useWorktrees() {
  const { userId: accountId } = useAuth();
  const computerPresence = useComputerStore((s) => s.presence);
  const roomStatus = useComputerStore((s) => s.status);
  const computerId = computerPresence?.computer?.id;
  const connectionState = roomStatus === 'open' ? 'online' : roomStatus === 'idle' ? 'checking' : 'offline';
  const canReadWorkers = computerAvailability(computerPresence && { ...computerPresence, readOnly: false }, connectionState, 'workspaces').canSend;
  const readsOnLanOnly = useReadsOnLanOnly();
  const canImportWorkers = computerAvailability(computerPresence, connectionState, 'workspaces').canSend;
  const canRecover = computerAvailability(computerPresence,
    connectionState, 'pull').canSend;
  const [state, setState] = React.useState<WorktreesState>(INITIAL);
  const submittedRef = React.useRef<
    Record<string, { requestId: string; messageId: string }>
  >({});
  const steeringRef = React.useRef(new Map<string, string>());
  const activeFollowups = React.useRef(new Set<string>());
  const stateRef = React.useRef(state);
  stateRef.current = state;
  const hydratedRef = React.useRef(false);
  const [hydrated, setHydrated] = React.useState(false);
  const [viewingWorker, setViewingWorker] = React.useState<string | null>(null);
  const historyReads = React.useRef(new HistoryReads());
  const [historyPages] = React.useState(() => new HistoryPages());
  React.useEffect(() => () => historyPages.clear(), [historyPages]);

  // LucidProvider is keyed by account, so hydration captures one signed-in identity.
  React.useEffect(() => {
    let alive = true;
    void loadWorktrees(accountId ?? '')
      .then((data) => {
        if (!alive || !data) return;
        const healed = healLanes(Object.fromEntries(Object.entries(data.workers).map(([id, lane]) =>
          [id, { ...lane, diff: lane.diff ? '' : lane.diff, messages: compactDiffs(lane.messages) }])));
        // A spawn can land while this read is still in flight, so restored lanes go UNDER
        // whatever is already live rather than over it.
        if (Object.keys(healed).length || data.selectedWorktrees) {
          setState((s) => ({ ...s, workers: { ...healed, ...s.workers }, selectedWorktrees: { ...data.selectedWorktrees, ...s.selectedWorktrees } }));
        }
      })
      .catch(() => {})
      // Unconditionally: a save we couldn't read is a reason to start empty, never a reason to
      // stop saving. Leaving this false would wedge persistence for the rest of the session.
      .finally(() => {
        hydratedRef.current = true;
        if (alive) setHydrated(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  // …then persist (debounced) on any change, once hydration is done. The guard is what stops the
  // empty initial state overwriting the file in the window before the read lands.
  React.useEffect(() => {
    if (!hydratedRef.current) return;
    const t = setTimeout(() => void saveWorktrees({ workers: state.workers, selectedWorktrees: state.selectedWorktrees }, accountId ?? ''), 100);
    return () => clearTimeout(t);
  }, [state.workers, state.selectedWorktrees, accountId]);

  const receiptKey = Object.values(state.workers)
    .flatMap((lane) =>
      lane.messages
        .filter((message) => message.requestId)
        .map((message) => `${message.requestId}:${message.state}`),
    )
    .join('|');
  React.useEffect(() => {
    if (hydratedRef.current)
      void saveWorktrees({ workers: stateRef.current.workers, selectedWorktrees: stateRef.current.selectedWorktrees }, accountId ?? '');
  }, [receiptKey, accountId]);

  const patchWorker = React.useCallback(
    (id: string, patch: Partial<WorkerLane>) => {
      setState((s) =>
        s.workers[id]
          ? {
              ...s,
              workers: { ...s.workers, [id]: { ...s.workers[id]!, ...patch } },
            }
          : s,
      );
    },
    [],
  );

  // Replies are keyed by message ID, so queued follow-ups cannot receive the active
  // worker's output. These same callbacks recover each receipt after a phone restart.
  const workerTurnCallbacks = React.useCallback(
    (workerId: string, messageId: string, resetOnFirstFrame = false): AskCallbacks => {
      const prepare = prepareTurnReplay(resetOnFirstFrame);
      const patch = (
        fn: (message: AskMessage) => AskMessage,
        remove?: 'cancel' | 'steer',
        receiptAt?: number,
      ) => {
        setState((previous) => {
          const lane = previous.workers[workerId];
          if (!lane) return previous;
          const at = lane.messages.findIndex((m) => m.id === messageId);
          if (at < 0 || hasSavedReplyOutcome(lane.messages[at]!)) return previous;
          const messages = remove
            ? settleQueuedMessage(lane.messages, messageId, remove, receiptAt)
            : lane.messages.map((m) => (m.id === messageId ? fn(m) : m));
          const running = messages.findLast(
            (m) => m.role === 'lucid' && m.state === 'streaming',
          );
          const waiting = messages.some((m) =>
            ['sending', 'queued', 'interrupted'].includes(m.state ?? ''),
          );
          const failed =
            messages.findLast((m) => m.role === 'lucid')?.state === 'error';
          return {
            ...previous,
            workers: {
              ...previous.workers,
              [workerId]: {
                ...lane,
                messages,
                sending: !!running,
                turnId: running?.requestId,
                status: running
                  ? 'working'
                  : waiting
                    ? 'queued'
                    : failed
                      ? 'failed'
                      : 'review',
              },
            },
          };
        });
      };
      const settled = () => {
        if (submittedRef.current[workerId]?.messageId === messageId)
          delete submittedRef.current[workerId];
        activeFollowups.current.delete(workerId);
      };
      const framePatch = (seq: number | undefined, fn: (message: AskMessage) => AskMessage) =>
        patch(m => seq !== undefined && seq <= (m.lastSeq ?? 0) ? m : fn(prepare(m)));
      let timing: import('@lucidity/shared').TurnTiming = {};
      return {
        onTiming: frame => {
          const next = applyTurnTiming(timing, frame);
          if (next === timing && !(frame.type === 'queue_state' && frame.state === 'running')) return;
          timing = next;
          patch(m => applyTranscriptTiming(m, frame));
        },
        onQueueState: (state, seq, held) => {
          if (state === 'running') activeFollowups.current.add(workerId);
          framePatch(seq, (m) => ({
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
        onSession: (resume, seq) => {
          patchWorker(workerId, { resume });
          framePatch(seq, (m) => ({ ...m, lastSeq: seq ?? m.lastSeq }));
        },
        onDelta: (text, seq) =>
          patch((m) => appendTurnDeltas(m, [{ text, seq }], prepare)),
        onAttachments: (attachments, requestId) => {
          setState(previous => {
            const lane = previous.workers[workerId];
            if (!lane) return previous;
            return { ...previous, workers: { ...previous.workers, [workerId]: { ...lane,
              messages: lane.messages.map(m => m.role === 'user' && m.requestId === requestId
                ? { ...m, attachments: attachments.reduce(withAttachment, m.attachments ?? []), attachmentComputerId: lane.computerId, images: undefined } : m) } } };
          });
        },
        onAttachment: (attachment, seq) => framePatch(seq, m => ({ ...m,
          attachments: withAttachment(m.attachments, attachment),
          attachmentComputerId: useComputerStore.getState().presence?.computer?.id,
          state: 'streaming', lastSeq: seq ?? m.lastSeq })),
        onDecisions: (set, seq) => framePatch(seq, m => ({ ...m, decisions: withDecisions(m.decisions, set), state: 'streaming', lastSeq: seq ?? m.lastSeq })),
        onArtifact: (artifact, seq) =>
          framePatch(seq, (m) => ({
            ...m,
            artifacts: withArtifact(m.artifacts, artifact),
            state: 'streaming',
            note: undefined,
            lastSeq: seq ?? m.lastSeq,
          })),
        onToolCall: (name, phase, seq) => {
          if (phase === 'start')
            framePatch(seq, (m) => ({
              ...m,
              state: 'streaming',
              lastSeq: seq ?? m.lastSeq,
              tools: [...(m.tools ?? []), { name, afterChars: m.text.length }],
            }));
        },
        onCodeResult: (diff, branch, mode, movedFrom, seq, checkpointWarning, changes) => {
          patchWorker(workerId, { diff: '', branch });
          framePatch(seq, (m) => compactDiff({
            ...m,
            diff,
            ...(changes ? { changes } : {}),
            branch,
            mode,
            movedFrom,
            checkpointWarning,
            lastSeq: seq ?? m.lastSeq,
          }));
        },
        onCodingProgress: (progress, seq) =>
          framePatch(seq, (m) => ({ ...m, progress, state: 'streaming', note: undefined, lastSeq: seq ?? m.lastSeq })),
        onApproval: (approval, seq) =>
          framePatch(seq, (m) => ({
            ...m,
            lastSeq: seq ?? m.lastSeq,
            approvals: [
              ...(m.approvals ?? []).filter((a) => a.id !== approval.id),
              approval,
            ],
          })),
        onApprovalResolved: (id, seq) =>
          framePatch(seq, (m) => ({
            ...m,
            lastSeq: seq ?? m.lastSeq,
            approvals: m.approvals?.filter((a) => a.id !== id),
          })),
        onDone: (full, meta) => {
          settled();
          if (meta.sessionId) patchWorker(workerId, { resume: meta.sessionId });
          framePatch(meta.seq, (m) => ({
            ...m,
            text: full || m.text,
            log: workingLogText(m.log ?? m.text, full || m.text),
            state: 'done',
            lastSeq: meta.seq ?? m.lastSeq,
            note: undefined,
            approvals: undefined,
          }));
        },
        onCancelled: (action, seq, at) => {
          settled();
          patch(
            (m) => ({ ...m, state: 'cancelled', lastSeq: seq ?? m.lastSeq, approvals: undefined }),
            action, at,
          );
        },
        onInterrupted: (note) => patch((m) => interruptTurn(m, note)),
        onGaveUp: () => {
          settled();
          patch(settleReplyRecovery);
        },
        onError: (note, seq, errorCode, failure) => {
          settled();
          patch((m) => ({ ...m, state: 'error', lastSeq: seq ?? m.lastSeq, note, errorCode, failure, approvals: undefined }));
        },
      };
    },
    [patchWorker],
  );

  const healedOnce = React.useRef<Set<string>>(new Set());
  const workerRecovery = React.useCallback((workerId: string, client: LucidRoomClient) => {
    const lane = stateRef.current.workers[workerId];
    if (!lane?.computerId || !lane.registered || lane.archived) return;
    return {
      computerId: lane.computerId, repoId: lane.repoId, workerId, mode: 'worktree' as const,
      current: () => {
        const live = stateRef.current.workers[workerId];
        return client === getSharedRoomClient() && live?.registered === true && !live.archived &&
          live.repoId === lane.repoId && live.computerId === lane.computerId;
      },
    };
  }, []);
  const recoverWorkerTurns = React.useCallback((onlyMissing = false) => {
    const client = getSharedRoomClient();
    if (!client?.availability('pull').canSend) return;
    for (const [workerId, lane] of Object.entries(stateRef.current.workers)) {
      const recovery = workerRecovery(workerId, client);
      if (!recovery || recovery.computerId !== client.getComputerPresence()?.computer?.id) continue;
      for (const message of lane.messages) {
        if (
          message.role !== 'lucid' ||
          !message.requestId ||
          // A saved message is the outbox's to resend until the computer confirms it.
          isSaved(message.requestId) ||
          (onlyMissing && client.hasSubscription(message.requestId)) ||
          !needsReplyRecovery(message)
        )
          continue;
        if (message.state === 'incomplete' || message.state === 'done' || message.state === 'cancelled') {
          const key = JSON.stringify([lane.computerId, workerId, message.requestId]);
          if (healedOnce.current.has(key)) continue;
          healedOnce.current.add(key);
        }
        client.pull(
          message.requestId,
          message.lastSeq ?? 0,
          workerTurnCallbacks(workerId, message.id, !message.lastSeq && hasTurnBody(message)),
          recovery,
        );
      }
    }
  }, [workerRecovery, workerTurnCallbacks]);
  // Runtime/usage heartbeats replace the presence object even while connected.
  // Only a connection or computer change needs to recover existing subscriptions;
  // pulling on every heartbeat falsely marks a healthy reply as interrupted.
  const outboxLoaded = useOutboxStore((s) => s.hydrated);
  React.useEffect(() => {
    if (hydrated && outboxLoaded && canRecover) { healedOnce.current.clear(); recoverWorkerTurns(); }
  }, [computerId, canRecover, hydrated, outboxLoaded, recoverWorkerTurns]);
  // Same once-a-minute look as the main chat, for a worktree turn nothing is subscribed to.
  React.useEffect(() => {
    if (!hydrated || roomStatus !== 'open') return;
    const timer = setInterval(() => recoverWorkerTurns(true), 60_000);
    return () => clearInterval(timer);
  }, [hydrated, roomStatus, recoverWorkerTurns]);
  React.useEffect(() => { recoverWorkerTurns(true); }, [receiptKey, recoverWorkerTurns]);
  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') { healedOnce.current.clear(); recoverWorkerTurns(); }
      if (status === 'background' && hydratedRef.current)
        void saveWorktrees({ workers: stateRef.current.workers, selectedWorktrees: stateRef.current.selectedWorktrees }, accountId ?? '');
    });
    return () => subscription.remove();
  }, [recoverWorkerTurns, accountId]);

  const attemptRef = React.useRef<(item: OutboxItem) => Promise<Attempt>>(null);
  const outbox = useOutbox('worker:', hydrated, {
    provider: (item) => {
      const lane = stateRef.current.workers[item.key.slice(7)];
      return item.sent?.switchTo?.provider ?? sessionProvider(lane?.resume) ?? pendingSwitch(lane?.messages ?? [])?.to;
    },
    attempt: (item) => attemptRef.current!(item),
  });

  /** Take back the bubbles of a message the computer never received. */
  const discardWorkerTurn = React.useCallback((workerId: string, requestId: string) => {
    if (submittedRef.current[workerId]?.requestId === requestId) delete submittedRef.current[workerId];
    const without = (current: WorktreesState) => {
      const lane = current.workers[workerId];
      if (!lane) return current;
      const messages = lane.messages.filter((m) => m.requestId !== requestId);
      return { ...current, workers: { ...current.workers, [workerId]: { ...lane, messages } } };
    };
    stateRef.current = without(stateRef.current);
    setState(without);
  }, []);

  // One worktree message on the wire. A saved one reports whether the computer took it.
  const dispatchWorker = React.useCallback(
    (repoId: string, workerId: string, prompt: string, images: ComposerImage[] | undefined, resendId: string | undefined,
      saved: { item: OutboxItem; settle: (attempt: Attempt) => void }) => {
      const client = getSharedRoomClient();
      const lane = stateRef.current.workers[workerId];
      if (!client || !lane || !savedCodeScope(saved.item, client)() ||
          lane.repoId !== repoId || lane.computerId !== saved.item.computerId || lane.archived) {
        saved.settle({ state: 'waiting', note: 'Checking the original conversation…' });
        return;
      }
      const history = lane.messages.filter((m) => m.requestId !== saved.item.id);
      const messageId = uuidv7();
      const previous = history.findLast(
        (m) =>
          m.role === 'lucid' &&
          m.requestId &&
          ['sending', 'queued', 'streaming', 'interrupted'].includes(
            m.state ?? '',
          ),
      );
      const submitted = submittedRef.current[workerId]?.requestId;
      const afterRequestId =
        (submitted !== saved.item.id ? submitted : undefined) ?? previous?.requestId;
      const switching = pendingSwitch(history);
      const context = saved.item.sent ?? {
        resume: lane.resume,
        afterRequestId,
        switchTo: switching ? switchFields(history, switching, !!afterRequestId) : undefined,
      };
      const cb = workerTurnCallbacks(workerId, messageId);
      const draftAccount = useComputerDraftStore.getState().account;
      const reply = saved.item.codeReply;
      const callbacks: AskCallbacks = {
        ...cb,
        onError: (error, seq, errorCode, failure) => {
          if (errorCode !== 'interrupted_unknown') restoreRejectedDraft(
            `worker:${workerId}`,
            { text: prompt, images, codeReply: reply },
            draftAccount,
          );
          cb.onError(error, seq, errorCode, failure);
        },
      };
      const revision = '0';
      const requestId = dispatchSavedCode({
        item: saved.item, client, context, revision,
        currentRevision: () => {
          const live = stateRef.current.workers[workerId];
          return live?.computerId === saved.item.computerId && live.repoId === repoId && !live.archived ? revision : undefined;
        },
        request: makeMobileCodeRequest({
          ...context, id: saved.item.id, repoId, prompt: prompt.trim() ? prompt : 'Inspect the attachments.',
          images, workerId, reply,
          revision: client.getComputerPresence()?.runtime?.features.includes('durable-delivery') ||
            canTryCodeLan(client, saved.item) ? revision : undefined,
        }),
        callbacks, settle: saved.settle, discard: () => discardWorkerTurn(workerId, saved.item.id),
      });
      submittedRef.current[workerId] = { requestId, messageId };
      setState((s) => {
        const current = s.workers[workerId];
        if (!current) return s;
        const kept = current.messages.filter((m) => m.requestId !== requestId);
        return {
          ...s,
          workers: {
            ...s.workers,
            [workerId]: {
              ...current,
              messages: [
                ...kept.map((m) =>
                  m.id === resendId ? { ...m, resent: true } : m,
                ),
                { id: uuidv7(), role: 'user', text: prompt, requestId, images: images?.map(attachmentEcho), replyTo: reply?.source, codeReply: reply },
                createSendingTurn(messageId, requestId, kept),
              ],
            },
          },
        };
      });
      return requestId;
    },
    [workerTurnCallbacks, discardWorkerTurn],
  );

  attemptRef.current = async (item) => {
    const workerId = item.key.slice(7);
    const lane = stateRef.current.workers[workerId];
    if (!lane) return { state: 'failed', note: 'This worktree is no longer on this phone.' };
    if (lane.archived) return { state: 'failed', note: 'This worktree is archived. Restore it, then retry.' };
    const account = useComputerDraftStore.getState().account;
    const replyProblem = codeReplyProblem(item.codeReply, account && lane.computerId === item.computerId
      ? { account, computer: item.computerId, repoId: lane.repoId, workerId, revision: '0' } : undefined, item.text, true);
    if (replyProblem) return { state: 'failed', note: replyProblem };
    const client = getSharedRoomClient();
    if (!client) return { state: 'waiting' };
    const current = savedCodeScope(item, client);
    if (!current()) return { state: 'waiting' };
    const images = item.sent?.wire ? item.images : await uploadSaved(item);
    const latest = useOutboxStore.getState().items.find((saved) => saved.id === item.id);
    if (!latest || !current() || stateRef.current.workers[workerId]?.computerId !== item.computerId) return { state: 'waiting' };
    return new Promise((settle) =>
      dispatchWorker(latest.repoId!, workerId, latest.text, images, undefined, { item: latest, settle }));
  };

  const sendToWorker = React.useCallback(
    async (repoId: string, workerId: string, prompt: string, resendId?: string, images?: ComposerImage[],
      /** Why the composer could not finish the attachments now. */
      later?: string, reply?: CodeReplyDraft) => {
      const client = getSharedRoomClient();
      const lane = stateRef.current.workers[workerId];
      if (!client || !lane) return;
      const account = useComputerDraftStore.getState().account;
      if (!account || useOutboxStore.getState().account !== account) return;
      const computer = useComputerStore.getState().presence?.computer?.id;
      const scope = account && computer && lane.computerId === computer && lane.repoId === repoId && lane.registered && !lane.archived
        ? { account, computer, repoId, workerId, revision: '0' } : undefined;
      if (resendId) {
        const index = lane.messages.findIndex(message => message.id === resendId);
        const original = lane.messages[index];
        const user = (original?.requestId && lane.messages.find(message =>
          message.role === 'user' && message.requestId === original.requestId)) ||
          lane.messages.slice(0, index).reverse().find(message => message.role === 'user');
        const source = user?.replyTo;
        reply = user?.codeReply ?? (source && scope ? {
          source, scope, messageId: source.messageId, excerpt: '', role: source.kind === 'reply' ? 'assistant' : 'user',
        } : undefined);
        if (source && !reply) {
          Alert.alert('Reply unavailable', 'Reconnect to the original conversation before retrying.');
          return;
        }
        if (reply && user?.attachments?.length && !user.images?.length) {
          Alert.alert('Attachments unavailable for retry', 'Select Reply again and reattach the files before sending.');
          return;
        }
        if (user?.images?.some(image => reply || image.video || image.file) && canResendTurn(original)) {
          void restoreVideoDraft(`worker:${workerId}`, user.text, user.images, reply);
          return;
        }
        if (reply && user) prompt = user.text;
      }
      if (!prompt.trim() && !images?.length) return;
      if (resendId && !canResendTurn(lane.messages.find((m) => m.id === resendId))) return;
      if (
        lane.archived ||
        (lane.computerId &&
          lane.computerId !==
            useComputerStore.getState().presence?.computer?.id)
      ) {
        restoreRejectedDraft(`worker:${workerId}`, { text: prompt, images, codeReply: reply });
        Alert.alert(
          'Worktree unavailable',
          'Restore this worktree on its paired computer before continuing.',
        );
        return;
      }
      const problem = codeReplyProblem(reply, scope, prompt, client.availability('message-replies', undefined, true).canSend);
      if (problem) {
        restoreRejectedDraft(`worker:${workerId}`, { text: prompt, images, codeReply: reply });
        Alert.alert('Reply unavailable', problem);
        return;
      }
      const available = client.availability(
        'code',
        sessionProvider(lane.resume) ?? pendingSwitch(lane.messages)?.to,
      );
      const computerId = useComputerStore.getState().presence?.computer?.id;
      const item: OutboxItem | undefined = computerId
        ? { id: uuidv7(), key: `worker:${workerId}`, computerId, revision: '0', repoId, text: prompt, images, codeReply: reply, createdAt: Date.now() }
        : undefined;
      if (item && (later || queuesFor(available) || outbox.holds(item.key))) {
        await useOutboxStore.getState().add({ ...item, note: later });
        if (resendId) patchWorker(workerId, { messages: lane.messages.map((m) => m.id === resendId ? { ...m, resent: true } : m) });
        return item.id;
      }
      if (!available.canSend || !client.availability('turn-queue').canSend) {
        restoreRejectedDraft(`worker:${workerId}`, { text: prompt, images, codeReply: reply });
        Alert.alert(
          available.canSend ? 'Computer update required' : available.title,
          available.canSend
            ? 'Update Lucidity on your computer to queue messages.'
            : available.detail,
        );
        return;
      }
      if (!item) return;
      await outbox.submit(item, () =>
        new Promise((settle) => dispatchWorker(repoId, workerId, prompt, images, resendId, { item, settle })));
      return item.id;
    },
    [dispatchWorker, outbox, patchWorker],
  );

  const continueWith = React.useCallback((workerId: string, to: ComputerProvider) => {
    const lane = stateRef.current.workers[workerId];
    if (!lane) return;
    if (lane.messages.some((m) => ['sending', 'queued', 'streaming', 'interrupted'].includes(m.state ?? ''))) {
      Alert.alert('Worker is busy', 'Finish or stop its active and queued messages before switching providers.');
      return;
    }
    if (!lane.resume && pendingSwitch(lane.messages)?.to === to) return;
    const notice: AskMessage = { id: uuidv7(), role: 'notice',
      text: `Continuing with ${PROVIDER_NAMES[to]}. The next message includes this conversation.`,
      handoff: { to, from: sessionProvider(lane.resume) ?? otherProvider(to) } };
    const worker = { ...lane, resume: undefined, messages: [...lane.messages, notice] };
    stateRef.current = { ...stateRef.current, workers: { ...stateRef.current.workers, [workerId]: worker } };
    setState(stateRef.current);
  }, []);

  const dropQueued = React.useCallback(async (workerId: string, id: string) => {
    const message = stateRef.current.workers[workerId]?.messages.find(
      (m) => m.id === id && m.state === 'queued',
    );
    const client = getSharedRoomClient();
    if (!client || !message?.requestId)
      throw new Error(
        'This message is no longer queued or your computer is disconnected.',
      );
    await client.controlQueued(message.requestId, 'cancel');
  }, []);

  const restoringRef = React.useRef(new Set<string>());
  const restoreWorker = React.useCallback(async (workerId: string) => {
    const lane = stateRef.current.workers[workerId];
    const client = getSharedRoomClient();
    if (!lane || !client || restoringRef.current.has(workerId)) return;
    const computerId = useComputerStore.getState().presence?.computer?.id;
    const availability = client.availability('workspaces');
    if (!availability.canSend) { Alert.alert(availability.title, availability.detail); return; }
    if (lane.computerId && lane.computerId !== computerId) {
      Alert.alert('Worktree unavailable', 'Connect the computer this worktree belongs to before restoring it.');
      return;
    }
    restoringRef.current.add(workerId);
    try {
      const snapshot = await client.workspaces({ action: 'restore', repoId: lane.repoId, workerId });
      if (client !== getSharedRoomClient() || computerId !== useComputerStore.getState().presence?.computer?.id) return;
      const restored = snapshot.workers.find((worker) => worker.workerId === workerId && worker.repoId === lane.repoId);
      if (!restored || restored.state === 'archived') throw new Error('The computer did not restore this worktree.');
      patchWorker(workerId, workspaceLane(restored, stateRef.current.workers[workerId]));
      showWorktreeRestoredToast(workerId);
    } catch (error) {
      Alert.alert('Could not restore worktree', (error as Error).message);
    } finally {
      restoringRef.current.delete(workerId);
    }
  }, [patchWorker]);

  const archivingRef = React.useRef(new Set<string>());
  const [archivingWorkers, setArchivingWorkers] = React.useState<ReadonlySet<string>>(new Set());
  const removeWorker = React.useCallback(
    async (workerId: string) => {
      const client = getSharedRoomClient();
      const lane = stateRef.current.workers[workerId];
      if (!client || !lane || archivingRef.current.has(workerId)) return;
      const availability = client.availability('workspaces');
      if (!availability.canSend) { Alert.alert(availability.title, availability.detail); return; }
      archivingRef.current.add(workerId);
      setArchivingWorkers(new Set(archivingRef.current));
      try {
        await client.workspaces({
          action: 'archive',
          repoId: lane.repoId,
          workerId,
        });
        patchWorker(workerId, { archived: true });
        useToastStore.getState().showToast('Worktree archived', () => {
          void restoreWorker(workerId);
        }, {
          durationMs: 8000,
          onSettings: () => router.push({ pathname: '/repo-settings', params: { repoId: lane.repoId } }),
        });
      } catch (error) {
        Alert.alert('Could not archive worktree', (error as Error).message);
      } finally {
        archivingRef.current.delete(workerId);
        setArchivingWorkers(new Set(archivingRef.current));
      }
    },
    [patchWorker, restoreWorker],
  );

  /** Stop the current run, including while reconnecting after its live lane was cleared. */
  const stopWorker = React.useCallback((workerId: string) => {
    const client = getSharedRoomClient();
    const lane = stateRef.current.workers[workerId];
    if (!client || !lane) return;
    const running = stoppableTurn(lane.messages);
    const requestId = running?.requestId ?? lane.turnId;
    if (!requestId) return;
    const code = workerRecovery(workerId, client);
    if (!code || code.computerId !== client.getComputerPresence()?.computer?.id) return;
    client.stop(requestId, running
      ? { sinceSeq: running.lastSeq ?? 0, cb: workerTurnCallbacks(workerId, running.id), code }
      : undefined);
  }, [workerRecovery, workerTurnCallbacks]);

  const steer = React.useCallback(async (workerId: string, text: string, expectedTurnId?: string): Promise<void> => {
    const lane = stateRef.current.workers[workerId];
    const active = lane && stoppableTurn(lane.messages);
    const client = getSharedRoomClient();
    if (!client || !active?.requestId || (expectedTurnId && active.requestId !== expectedTurnId)) throw new Error('This worktree has no running turn. Your draft is kept.');
    const requestId = await client.steer(active.requestId, text);
    setState(previous => {
      const current = previous.workers[workerId];
      if (!current || current.messages.some(message => message.requestId === requestId)) return previous;
      return { ...previous, workers: { ...previous.workers, [workerId]: { ...current, messages: [
        ...current.messages,
        anchorSteering({ id: uuidv7(), requestId, role: 'user', text }, active),
      ] } } };
    });
  }, []);

  const steerQueued = React.useCallback(
    async (workerId: string, id: string) => {
      if (steeringRef.current.has(workerId)) return;
      const lane = stateRef.current.workers[workerId];
      const message = lane?.messages.find(
        (m) => m.id === id && m.state === 'queued',
      );
      const client = getSharedRoomClient();
      const active = lane?.messages.findLast(
        (m) => m.role === 'lucid' && m.state === 'streaming',
      );
      if (!client || !message?.requestId || !active?.requestId)
        throw new Error('This worktree has no running turn.');
      steeringRef.current.set(workerId, id);
      try {
        await client.controlQueued(
          message.requestId,
          'steer',
          active.requestId,
        );
      } finally {
        steeringRef.current.delete(workerId);
      }
    },
    [],
  );

  const creating = React.useRef(new Map<string, Promise<void>>());
  const retrySetup = React.useCallback((workerId: string) => {
    const lane = stateRef.current.workers[workerId];
    const client = getSharedRoomClient();
    if (!lane || !client || creating.current.has(workerId)) return;
    const computerId = useComputerStore.getState().presence?.computer?.id;
    if (lane.computerId && lane.computerId !== computerId) return;
    const availability = client.availability('workspaces');
    if (!availability.canSend) { Alert.alert(availability.title, availability.detail); return; }
    const pending = setupWorktree({ repoId: lane.repoId, workerId, computerId }, {
      read: () => stateRef.current.workers[workerId],
      write: (update) => {
        setState((current) => {
          const next = { ...current, workers: { ...current.workers, [workerId]: update(current.workers[workerId]) } };
          stateRef.current = next;
          return next;
        });
      },
      request: (command) => client.workspaces(command),
    });
    creating.current.set(workerId, pending);
    void pending.finally(() => creating.current.delete(workerId));
  }, []);
  const runSetup = React.useCallback(async (workerId: string) => {
    const lane = stateRef.current.workers[workerId];
    const client = getSharedRoomClient();
    if (!lane || !client || lane.setup === 'running') return;
    try {
      const snapshot = await client.workspaces({ action: 'setup', repoId: lane.repoId, workerId });
      const worker = snapshot.workers.find((row) => row.workerId === workerId);
      if (worker) patchWorker(workerId, workspaceLane(worker, stateRef.current.workers[workerId]));
    } catch (error) {
      Alert.alert('Could not run setup', (error as Error).message);
    }
  }, [patchWorker]);
  const selectWorktree = React.useCallback((repoId: string, workerId: string | null) => {
    const computerId = useComputerStore.getState().presence?.computer?.id;
    const key = selectionKey(computerId, repoId);
    stateRef.current = { ...stateRef.current, selectedWorktrees: { ...stateRef.current.selectedWorktrees, [key]: workerId } };
    setState((current) => ({ ...current, selectedWorktrees: { ...current.selectedWorktrees, [key]: workerId } }));
  }, []);
  const createWorker = React.useCallback((repoId: string): string | null => {
    const client = getSharedRoomClient();
    if (!client) return null;
    const availability = client.availability('workspaces');
    if (!availability.canSend) { Alert.alert(availability.title, availability.detail); return null; }
    const workerId = uuidv7();
    const lane: WorkerLane = { workerId, repoId, title: 'New worktree', brief: '', messages: [],
      computerId: useComputerStore.getState().presence?.computer?.id, status: 'queued', setupState: 'creating' };
    stateRef.current = { ...stateRef.current, workers: { ...stateRef.current.workers, [workerId]: lane } };
    setState((current) => ({ ...current, workers: { ...current.workers, [workerId]: lane } }));
    selectWorktree(repoId, workerId);
    retrySetup(workerId);
    return workerId;
  }, [retrySetup, selectWorktree]);

  /** Drop what this phone still holds for a worktree the computer has deleted. */
  const forgetWorker = React.useCallback((workerId: string) => {
    const lane = stateRef.current.workers[workerId];
    if (lane) historyPages.clear(historyKey(accountId, lane.computerId ?? useComputerStore.getState().presence?.computer?.id, lane.repoId, workerId));
    delete submittedRef.current[workerId];
    activeFollowups.current.delete(workerId);
    for (const item of useOutboxStore.getState().items)
      if (item.key === `worker:${workerId}`) void useOutboxStore.getState().remove(item.id).catch(() => {});
    setState((current) => {
      const { [workerId]: _, ...workers } = current.workers;
      const next = { ...current, workers };
      stateRef.current = next;
      return next;
    });
  }, [accountId, historyPages]);

  const workspaceRevisions = React.useRef(new Map<string, number>());
  const applyWorkspaceSnapshot = React.useCallback((snapshot: WorkspaceSnapshot, sourceComputer: string, fullList = false) => {
    const computer = useComputerStore.getState();
    if (!hydratedRef.current || computer.account !== accountId || sourceComputer !== computer.presence?.computer?.id) return;
    const revision = snapshot.scope?.revision;
    if (revision !== undefined && revision < (workspaceRevisions.current.get(sourceComputer) ?? -1)) return;
    if (revision !== undefined) workspaceRevisions.current.set(sourceComputer, revision);
    // Use the latest React state: a terminal stream frame can be queued in the same batch.
    setState(current => {
      const result = reconcileWorktrees(current.workers, snapshot, sourceComputer);
      const notices = result.notices.map(notice => ({ notice, computerId: sourceComputer,
        key: JSON.stringify([sourceComputer, revision, notice.workerId, notice.action, notice.state, notice.message]) }));
      const desktopNavigation = snapshot.desktopOpenRepos !== undefined
        ? { computerId: sourceComputer, openRepos: snapshot.desktopOpenRepos }
        : fullList ? undefined : current.desktopNavigation;
      return { ...current, workers: result.workers, error: undefined,
        desktopNavigation, workspaceNotices: [...(current.workspaceNotices ?? []), ...notices] };
    });
  }, [accountId]);
  const shownWorkspaceNotices = React.useRef(new Set<string>());
  React.useEffect(() => {
    const pending = state.workspaceNotices;
    if (!pending?.length) return;
    for (const { notice, computerId: sourceComputer, key } of pending) {
      if (shownWorkspaceNotices.current.has(key)) continue;
      shownWorkspaceNotices.current.add(key);
      if (sourceComputer !== useComputerStore.getState().presence?.computer?.id) continue;
      // The local archive button already owns its toast and Undo action.
      if (archivingRef.current.has(notice.workerId)) continue;
      const currentComputer = () => sourceComputer === useComputerStore.getState().presence?.computer?.id;
      if (notice.action === 'archive' && notice.state === 'done') {
        useToastStore.getState().showToast('Worktree archived', () => {
          if (currentComputer()) void restoreWorker(notice.workerId);
        }, { durationMs: 8_000 });
      } else if (notice.state === 'failed' || notice.state === 'blocked') {
        useToastStore.getState().showToast(notice.state === 'blocked' ? 'Deletion needs review' : `Could not ${notice.action} worktree`,
          () => { if (currentComputer()) Alert.alert(notice.title, notice.message); },
          { actionLabel: 'Details', durationMs: 10_000 });
      } else if (notice.state === 'done') {
        useToastStore.getState().showToast('Worktree deleted', () => {}, { actionLabel: 'Dismiss', durationMs: 6_000 });
      } else {
        const label = notice.state === 'waiting'
          ? (notice.action === 'archive' ? 'Archive requested' : 'Deletion requested')
          : (notice.action === 'archive' ? 'Archiving worktree…' : 'Deleting worktree…');
        useToastStore.getState().showToast(label,
          () => { if (currentComputer()) Alert.alert(notice.title, notice.message); },
          { actionLabel: 'Details', durationMs: 6_000 });
      }
    }
    const handled = new Set(pending.map(item => item.key));
    setState(current => ({ ...current, workspaceNotices: current.workspaceNotices?.filter(item => !handled.has(item.key)) }));
    // Keep only the current batch for Strict Mode effect replay, not a lifetime notification log.
    shownWorkspaceNotices.current = handled;
  }, [state.workspaceNotices, restoreWorker]);
  React.useEffect(() => {
    for (const id of Object.keys(submittedRef.current)) {
      if (!state.workers[id]) { delete submittedRef.current[id]; activeFollowups.current.delete(id); }
    }
  }, [state.workers]);
  React.useEffect(() => {
    if (!hydrated) return;
    return getSharedRoomClient()?.subscribeWorkspaces(applyWorkspaceSnapshot);
  }, [hydrated, roomStatus, computerId, applyWorkspaceSnapshot]);

  const refreshingWorkers = React.useRef<{
    computerId: string; client: NonNullable<ReturnType<typeof getSharedRoomClient>>;
    token: symbol; listed: Promise<void>; done: Promise<void>;
  } | undefined>(undefined);
  const refreshWorkers = React.useCallback(async (firstListOnly = false) => {
    const client = getSharedRoomClient();
    const computer = useComputerStore.getState();
    const computerId = computer.presence?.computer?.id;
    if (!hydratedRef.current || !computerId || computer.account !== accountId || !client?.availability('workspaces', undefined, true).canSend) return;
    const pending = refreshingWorkers.current;
    if (pending?.client === client && pending.computerId === computerId) return firstListOnly ? pending.listed : pending.done;
    const token = Symbol();
    const current = () => {
      const computer = useComputerStore.getState();
      return refreshingWorkers.current?.token === token && client === getSharedRoomClient() &&
        computer.account === accountId && computer.presence?.computer?.id === computerId;
    };
    const list = async () => {
      const snapshot = await client.workspaces({ action: 'list' });
      if (current()) applyWorkspaceSnapshot(snapshot, computerId, true);
    };
    const listed = list();
    const refresh = async () => {
      try {
        await listed;
        let imported = false;
        for (const lane of Object.values(stateRef.current.workers)) {
          if (!current() || !client.availability('workspaces').canSend) break;
          if (lane.registered || lane.setupState || (lane.computerId && lane.computerId !== computerId)) continue;
          await client.workspaces({ action: 'import', repoId: lane.repoId, workerId: lane.workerId,
            title: lane.title.slice(0, 200), brief: lane.brief,
            legacy: { messages: lane.messages.map(m => ({ ...m })), resume: lane.resume } });
          if (!current()) return;
          patchWorker(lane.workerId, { registered: true, computerId });
          imported = true;
        }
        if (imported && current()) await list();
      } catch (error) {
        if (current()) setState(s => ({ ...s, error: (error as Error).message }));
      }
    };
    const done = refresh();
    refreshingWorkers.current = { computerId, client, token, listed, done };
    void done.then(() => { if (refreshingWorkers.current?.done === done) refreshingWorkers.current = undefined; });
    return firstListOnly ? listed : done;
  }, [accountId, patchWorker, applyWorkspaceSnapshot]);

  React.useEffect(() => {
    if (!canReadWorkers) refreshingWorkers.current = undefined;
  }, [canReadWorkers]);
  const readInitialWorkspaces = React.useCallback(() => refreshWorkers(true), [refreshWorkers]);
  const restoringWorkspaces = useWorkspaceRestore(hydrated && canReadWorkers ? computerId : undefined,
    readInitialWorkspaces);
  React.useEffect(() => {
    if (canImportWorkers && hydrated) void refreshWorkers();
  }, [computerId, canImportWorkers, hydrated, refreshWorkers]);

  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', next => { if (next === 'active') void refreshWorkers(); });
    return () => subscription.remove();
  }, [refreshWorkers]);

  const preparing = Object.values(state.workers).some((lane) => (lane.setupState === 'creating' || lane.setup === 'running') && !lane.archived);
  React.useEffect(() => {
    if (!preparing || roomStatus !== 'open') return;
    let busy = false;
    const timer = setInterval(() => {
      if (busy) return;
      busy = true;
      void refreshWorkers().finally(() => { busy = false; });
    }, 2_000);
    return () => clearInterval(timer);
  }, [preparing, roomStatus, refreshWorkers]);

  const loadWorker = React.useCallback(
    async (workerId: string, observedRepo?: string) => {
      const client = getSharedRoomClient();
      const lane = stateRef.current.workers[workerId];
      const repoId = lane?.repoId ?? observedRepo;
      if (!repoId || lane?.setupState === 'creating' || !client ||
          !(client.availability('workspaces', undefined, true).canSend || client.readsOnLanOnly())) return;
      const sourceComputer = useComputerStore.getState().presence?.computer?.id;
      if (!sourceComputer || (lane?.computerId && lane.computerId !== sourceComputer)) return;
      const catalogRevision = workspaceRevisions.current.get(sourceComputer);
      const key = historyKey(accountId, sourceComputer, repoId, workerId);
      const active = () => {
        const computer = useComputerStore.getState();
        return client === getSharedRoomClient() && computer.account === accountId &&
          sourceComputer === computer.presence?.computer?.id && (!lane || !!stateRef.current.workers[workerId]);
      };
      return historyReads.current.run(key, async () => {
        if (!active()) return;
        try {
          const command = { action: 'history' as const, repoId, workerId };
          const head = await client.workspaces(command);
          if (!head.workers.some(worker => worker.workerId === workerId && worker.repoId === repoId) ||
              (head.scope && head.scope.revision < (workspaceRevisions.current.get(sourceComputer) ?? -1))) return;
          historyPages.update(key, head, async command => {
            if (!client.availability('workspaces', undefined, true).canSend) throw new Error('Computer unavailable');
            return client.workspaces(command);
          }, command, (complete, retained) => {
            if (!active()) return false;
            setState((s) => {
              if (!active()) return s;
              if (complete.scope && complete.scope.revision < (workspaceRevisions.current.get(sourceComputer) ?? -1)) return s;
              const catalogChanged = catalogRevision !== workspaceRevisions.current.get(sourceComputer);
              if (catalogChanged && !s.workers[workerId]) return s;
              const worker = complete.workers.find(worker => worker.workerId === workerId && worker.repoId === repoId);
              if (!worker) return s;
              const current = s.workers[workerId] ?? { ...workspaceLane(worker), computerId: sourceComputer };
              const messages = workerHistory(complete, current.messages, sourceComputer, retained);
              const running = messages.findLast(
                (m) => m.role === 'lucid' && m.state === 'streaming',
              );
              const queued = messages.some((m) =>
                ['queued', 'sending', 'interrupted'].includes(m.state ?? ''),
              );
              return {
                ...s,
                workers: {
                  ...s.workers,
                  [workerId]: {
                    ...(catalogChanged ? current : workspaceLane(worker, current)),
                    messages,
                    sending: !!running,
                    turnId: running?.requestId,
                    status: running
                      ? 'working'
                      : queued
                        ? 'queued'
                        : worker.state === 'setup_failed'
                          ? 'failed'
                          : 'review',
                  },
                },
              };
            });
          }, active);
        } catch (error) {
          if (!active()) return;
          patchWorker(workerId, { detail: (error as Error).message });
          throw error;
        }
      }, observedRepo !== undefined);
    },
    [accountId, historyPages, patchWorker],
  );

  const resumeQueued = React.useCallback(async (workerId: string, id: string) => {
    const message = stateRef.current.workers[workerId]?.messages.find((m) => m.id === id && m.state === 'queued');
    const client = getSharedRoomClient();
    if (!client || !message?.requestId)
      throw new Error('This message is no longer queued or your computer is disconnected.');
    await client.controlQueued(message.requestId, 'resume');
    // Messages sent from another device only change when their history is read again.
    await loadWorker(workerId).catch(() => {});
  }, [loadWorker]);

  const viewedLane = viewingWorker ? state.workers[viewingWorker] : undefined;
  const historyRefresh = useConversationRefresh(hydrated && viewedLane?.registered && viewedLane.setupState !== 'creating'
    ? historyKey(accountId, computerId, viewedLane.repoId, viewedLane.workerId) : null, canReadWorkers || readsOnLanOnly,
  React.useCallback(async () => { if (viewingWorker) await loadWorker(viewingWorker); }, [viewingWorker, loadWorker]));

  React.useEffect(() => {
    if (!hydrated) return;
    return getSharedRoomClient()?.subscribeCodeHistory((scope) => {
      if (scope.workerId && scope.repoId) void loadWorker(scope.workerId, scope.repoId).catch(() => {});
    });
  }, [hydrated, roomStatus, computerId, loadWorker]);

  const reset = React.useCallback(() => {
    historyPages.clear();
    activeFollowups.current.clear();
    submittedRef.current = {};
    setState(INITIAL);
  }, [historyPages]);
  const setOverview = React.useCallback((workerId: string, overview: import('@lucidity/shared').ConversationOverview) => {
    patchWorker(workerId, { overview });
  }, [patchWorker]);
  const visible = Object.fromEntries(
    Object.entries(state.workers).filter(
      ([, lane]) => !lane.computerId || lane.computerId === computerId,
    ),
  );
  React.useEffect(() => {
    const lane = viewingWorker ? state.workers[viewingWorker] : undefined;
    const receipt = workerReceipt(lane?.messages.findLast((message) => message.role === 'lucid'));
    if (lane && receipt && lane.readThrough !== receipt) patchWorker(lane.workerId, { readThrough: receipt });
  }, [state.workers, viewingWorker, patchWorker]);
  React.useEffect(() => {
    useWorktreeAttentionStore.getState().setLanes(Object.values(state.workers)
      .filter((lane) => (!lane.computerId || lane.computerId === computerId) && workerNeedsAttention(lane, viewingWorker))
      .map((lane) => ({ workerId: lane.workerId, repoId: lane.repoId, title: lane.title,
        blocked: lane.messages.findLast((message) => message.role === 'lucid')?.state !== 'done' })));
  }, [state.workers, computerId, viewingWorker]);
  React.useEffect(() => () => useWorktreeAttentionStore.getState().setLanes([]), []);
  return {
    state: { ...state, workers: visible },
    hydrated,
    restoringWorkspaces,
    setViewingWorker,
    refreshWorkers,
    setOverview,
    runSetup,
    createWorker,
    retrySetup,
    selectWorktree,
    selectedWorker: (repoId: string) => selectedWorktree(state.selectedWorktrees, state.workers, computerId, repoId),
    restoreWorker,
    forgetWorker,
    loadWorker,
    historyPages,
    historyRefresh,
    dropQueued,
    sendToWorker,
    continueWith,
    steer,
    resumeQueued,
    steerQueued,
    removeWorker,
    archivingWorkers,
    stopWorker,
    reset,
  };
}
