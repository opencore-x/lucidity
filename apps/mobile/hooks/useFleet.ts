import { sessionProvider } from '@lucidity/shared';
import { interruptTurn } from '@/lib/chat-transcript';
import { useComputerStore } from '@/stores/computerStore';
import { useComputerDraftStore, restoreRejectedDraft } from '@/stores/computerDraftStore';
import { Alert, AppState } from 'react-native';
import * as React from 'react';
import { uuidv7 } from 'uuidv7';
import type { FleetPlan, WorkerStatus } from '@lucidity/shared';
import { getSharedRoomClient, type AskCallbacks } from '@/lib/roomClient';
import { clampTitle } from '@/hooks/fleetLead';
import { healLanes } from '@/lib/fleetHeal';
import { workingLogText } from '@/lib/workingLog';
import { loadFleet, saveFleet } from '@/lib/fleetStore';
import type { AskMessage } from '@/hooks/useLucidAsk';

/**
 * The workers running on one repo. Kept OUT of the giant useLucidAsk provider — it borrows the
 * shared room client and drives the `conduct` protocol itself.
 *
 * Lanes accumulate: each message at the board `spawn()`s another worker (a one-worker `conduct
 * run` that delivers its own PR), and `sendToWorker()` steers one you've drilled into. A worker's
 * frames arrive two ways — a spawn streams under `requestId === workerId` (subscribed here), a
 * steer under its own `code` turn's id — and both land in the same lane.
 */

export type FleetPhase = 'idle' | 'running' | 'done' | 'error';

export interface WorkerLane {
  workerId: string;
  /** The repo this worker runs on. Lanes for every repo share one fleet state, so the board and
   *  attention counts filter on this — without it a repo's cards leak onto every other repo. */
  repoId: string;
  title: string;
  brief: string;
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
  /** A chat turn to this worker is in flight. */
  sending?: boolean;
  /** The in-flight chat turn's request id, so it can be stopped. */
  turnId?: string;
  /** The conduct turn that runs this worker's spawn. A spawned worker has no `turnId` — that's
   *  only a steer — so this is the id the daemon can actually abort when the worker is removed. */
  conductId?: string;
  /** This worker's own PR once delivered (per-feature delivery); `prError` if it couldn't open. */
  prUrl?: string;
  prError?: string;
}

export interface FleetState {
  phase: FleetPhase;
  /** The conduct turn's request id, so the whole fleet can be stopped. */
  conductTurnId?: string;
  repoId?: string;
  workers: Record<string, WorkerLane>;
  result?: { delivered: number; total: number };
  error?: string;
}

const INITIAL: FleetState = {
  phase: 'idle',
  workers: {},
};

function toolVerb(name: string): string {
  return name === 'Read'
    ? 'Reading a file…'
    : name === 'Edit' || name === 'Write' || name === 'MultiEdit'
      ? 'Editing…'
      : name === 'Bash'
        ? 'Running a command…'
        : name === 'Grep' || name === 'Glob'
          ? 'Searching…'
          : `${name}…`;
}
function lastLine(s: string): string | undefined {
  return s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .pop();
}

export function useFleet() {
  const computerPresence = useComputerStore((s) => s.presence);
  const roomStatus = useComputerStore((s) => s.status);
  const [state, setState] = React.useState<FleetState>(INITIAL);
  const submittedRef = React.useRef<Record<string, { requestId: string; messageId: string }>>({});
  const steeringRef = React.useRef(new Map<string, string>());
  const activeFollowups = React.useRef(new Set<string>());
  const stateRef = React.useRef(state);
  stateRef.current = state;
  const hydratedRef = React.useRef(false);
  const [hydrated, setHydrated] = React.useState(false);

  // Hydrate the saved lanes once on mount (#302). Only `workers` is restored: `phase` and
  // `conductTurnId` describe a conduct turn that died with the process, and putting them back
  // would leave Stop firing at a request id nobody holds.
  React.useEffect(() => {
    let alive = true;
    void loadFleet()
      .then((data) => {
        if (!alive || !data) return;
        const healed = healLanes(data.workers);
        // A spawn can land while this read is still in flight, so restored lanes go UNDER
        // whatever is already live rather than over it.
        if (Object.keys(healed).length) {
          setState((s) => ({ ...s, workers: { ...healed, ...s.workers } }));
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
    const t = setTimeout(() => void saveFleet({ workers: state.workers }), 100);
    return () => clearTimeout(t);
  }, [state.workers]);

  const receiptKey = Object.values(state.workers)
    .flatMap((lane) =>
      lane.messages
        .filter((message) => message.requestId)
        .map((message) => `${message.requestId}:${message.state}`)
    )
    .join('|');
  React.useEffect(() => {
    if (hydratedRef.current) void saveFleet({ workers: stateRef.current.workers });
  }, [receiptKey]);

  const patchWorker = React.useCallback((id: string, patch: Partial<WorkerLane>) => {
    setState((s) =>
      s.workers[id] ? { ...s, workers: { ...s.workers, [id]: { ...s.workers[id]!, ...patch } } } : s
    );
  }, []);

  // The conductor owns the first reply; later queued turns have their own message IDs.
  const patchSpawnReply = React.useCallback((id: string, fn: (m: AskMessage) => AskMessage) => {
    setState((s) => {
      const lane = s.workers[id];
      if (!lane) return s;
      const msgs = lane.messages;
      let li = -1;
      for (let i = 0; i < msgs.length; i++) {
        if (msgs[i]!.role === 'lucid') {
          li = i;
          break;
        }
      }
      if (li < 0) return s;
      const next = msgs.slice();
      next[li] = fn(next[li]!);
      return { ...s, workers: { ...s.workers, [id]: { ...lane, messages: next } } };
    });
  }, []);

  const appendDelta = React.useCallback((id: string, t: string, seq?: number) => {
    setState((s) => {
      const lane = s.workers[id];
      if (!lane) return s;
      const msgs = lane.messages;
      let li = -1;
      for (let i = 0; i < msgs.length; i++) {
        if (msgs[i]!.role === 'lucid') {
          li = i;
          break;
        }
      }
      if (li < 0) return s;
      const next = msgs.slice();
      const text = next[li]!.text + t;
      next[li] = {
        ...next[li]!,
        text,
        state: 'streaming',
        note: undefined,
        lastSeq: seq ?? next[li]!.lastSeq,
      };
      return {
        ...s,
        workers: {
          ...s.workers,
          [id]: { ...lane, messages: next, detail: lastLine(text)?.slice(0, 90) ?? lane.detail },
        },
      };
    });
  }, []);

  // Frames for a worker's OWN stream (requestId === workerId): deltas append to its first lucid
  // message, a tool anchors to it, the result carries the diff (both on the message, for the chat
  // bubble, and on the lane, for the board card's "scoped only" check).
  const autoWorkerCb = React.useCallback(
    (id: string): AskCallbacks => ({
      onSession: (sessionId, seq) => {
        patchWorker(id, { resume: sessionId });
        patchSpawnReply(id, (m) => ({ ...m, lastSeq: seq ?? m.lastSeq }));
      },
      onApproval: (approval, seq) =>
        patchSpawnReply(id, (m) => ({
          ...m,
          lastSeq: seq ?? m.lastSeq,
          state: 'streaming',
          note: undefined,
          approvals: [...(m.approvals ?? []).filter((a) => a.id !== approval.id), approval],
        })),
      onApprovalResolved: (approvalId, seq) =>
        patchSpawnReply(id, (m) => ({
          ...m,
          lastSeq: seq ?? m.lastSeq,
          approvals: m.approvals?.filter((a) => a.id !== approvalId),
        })),
      onDelta: (t, seq) => appendDelta(id, t, seq),
      onToolCall: (name, phase, seq) => {
        if (phase === 'start') {
          patchSpawnReply(id, (m) => ({
            ...m,
            lastSeq: seq ?? m.lastSeq,
            tools: [...(m.tools ?? []), { name, afterChars: m.text.length }],
          }));
          patchWorker(id, { detail: toolVerb(name) });
        }
      },
      onCodeResult: (diff, branch, mode, movedFrom, seq) => {
        patchWorker(id, { diff, branch });
        patchSpawnReply(id, (m) => ({
          ...m,
          diff,
          branch,
          mode,
          movedFrom,
          lastSeq: seq ?? m.lastSeq,
        }));
      },
      // A spawn IS the worker's first turn, so its `done` carries the session id every later
      // steer has to resume from. Dropping it here left `resume` undefined until a steer of its
      // own had finished, which meant the first thing you ever said to a worker was answered by
      // a fresh session that had never seen the brief it had just finished coding. Silent, too:
      // nothing was resumed, so the daemon had no failed resume to report as `freshStart`.
      onDone: (_full, meta) => {
        if (meta.sessionId) patchWorker(id, { resume: meta.sessionId });
      },
      onCancelled: () =>
        patchSpawnReply(id, (m) => ({ ...m, state: 'cancelled', approvals: undefined })),
      onError: () => {},
    }),
    [appendDelta, patchSpawnReply, patchWorker]
  );

  // Incremental: add ONE more worker to the running fleet WITHOUT resetting the others — fires a
  // one-worker auto run that delivers its own PR. This is "keep telling Lucid what you want": each
  // call spins up another agent in parallel. Because per-feature delivery makes workers fully
  // independent, a spawn is just a run with a single-worker plan; the lanes accumulate here.
  const spawn = React.useCallback(
    (repoId: string, brief: string, title?: string): string | null => {
      const draftAccount = useComputerDraftStore.getState().account;
      const client = getSharedRoomClient();
      if (!client) {
        setState((s) => ({ ...s, phase: 'error', error: 'Not connected to Lucid.' }));
        return null;
      }
      const available = client.availability('conduct');
      if (!available.canSend) {
        restoreRejectedDraft(`code:${repoId}`, { text: brief });
        Alert.alert(available.title, available.detail);
        return null;
      }
      const trimmed = brief.trim();
      if (!trimmed) return null;
      const workerId = uuidv7();
      const briefMsgId = uuidv7();
      const replyMsgId = uuidv7();
      // The Lead names a worker when it routed one, but the FIRST worker on a board skips routing
      // (nothing to route between) — so without clamping here, worker 1 wears its whole brief on
      // the card while every worker after it gets a short name.
      const laneTitle = clampTitle(title?.trim() || trimmed.split('\n')[0] || 'New task');
      const singlePlan: FleetPlan = {
        goal: laneTitle,
        workers: [
          {
            workerId,
            title: laneTitle,
            brief: trimmed,
            ownedPaths: [],
            mergeOrder: Object.keys(stateRef.current.workers).length + 1,
          },
        ],
      };
      setState((s) => ({
        ...s,
        phase: 'running',
        flow: 'auto',
        repoId,
        workers: {
          ...s.workers,
          [workerId]: {
            workerId,
            repoId,
            title: laneTitle,
            brief: trimmed,
            status: 'working',
            messages: [
              { id: briefMsgId, role: 'user', text: trimmed },
              { id: replyMsgId, role: 'lucid', text: '', state: 'streaming', requestId: workerId },
            ],
          },
        },
        result: undefined,
      }));
      const cb: AskCallbacks = {
        onDelta: () => {},
        onDone: () => {},
        onError: (m) => {
          if (activeFollowups.current.has(workerId)) return;
          restoreRejectedDraft(`code:${repoId}`, { text: brief }, draftAccount);
          patchWorker(workerId, { status: 'failed', detail: m });
          patchSpawnReply(workerId, (msg) => ({ ...msg, state: 'error', note: m }));
        },
        onFleetPlan: (p) => {
          for (const pw of p.workers)
            client.subscribeWorker(pw.workerId, autoWorkerCb(pw.workerId));
        },
        onWorkerStatus: (wid, status, meta) => {
          patchWorker(wid, {
            status,
            ...(meta.detail ? { detail: meta.detail } : {}),
            ...(meta.diffStat ? { diffStat: meta.diffStat } : {}),
          });
          // The spawned worker's turn settles via status (it has no onDone) — close its streaming
          // lucid bubble when it leaves 'working'.
          if (status !== 'working' && !activeFollowups.current.has(wid)) {
            patchSpawnReply(wid, (msg) =>
              msg.state === 'cancelled'
                ? msg
                : { ...msg, state: status === 'failed' ? 'error' : 'done' }
            );
          }
        },
        onWorkerPr: (wid, meta) =>
          patchWorker(wid, {
            ...(meta.url ? { prUrl: meta.url } : {}),
            ...(meta.error ? { prError: meta.error } : {}),
          }),
        // One worker delivered; others may still be running or yet to be added — never end the fleet.
        onFleetDone: () => {},
      };
      // ephemeral: a quick incremental spawn shouldn't create a parent task on the board.
      const id = client.conduct(repoId, 'run', trimmed, cb, singlePlan, undefined, true);
      setState((s) => ({ ...s, conductTurnId: id }));
      patchWorker(workerId, { conductId: id });
      return workerId;
    },
    [autoWorkerCb, patchWorker, patchSpawnReply]
  );

  // Replies are keyed by message ID, so queued follow-ups cannot receive the active
  // worker's output. These same callbacks recover each receipt after a phone restart.
  const workerTurnCallbacks = React.useCallback(
    (workerId: string, messageId: string): AskCallbacks => {
      const patch = (fn: (message: AskMessage) => AskMessage, remove?: 'cancel' | 'steer') => {
        setState((previous) => {
          const lane = previous.workers[workerId];
          if (!lane) return previous;
          const at = lane.messages.findIndex((m) => m.id === messageId);
          if (at < 0) return previous;
          const from = remove === 'cancel' && lane.messages[at - 1]?.role === 'user' ? at - 1 : at;
          const messages = remove
            ? [...lane.messages.slice(0, from), ...lane.messages.slice(at + 1)]
            : lane.messages.map((m) => (m.id === messageId ? fn(m) : m));
          const running = messages.findLast((m) => m.role === 'lucid' && m.state === 'streaming');
          const waiting = messages.some((m) =>
            ['sending', 'queued', 'interrupted'].includes(m.state ?? '')
          );
          const failed = messages.findLast((m) => m.role === 'lucid')?.state === 'error';
          return {
            ...previous,
            workers: {
              ...previous.workers,
              [workerId]: {
                ...lane,
                messages,
                sending: !!running,
                turnId: running?.requestId,
                status: running ? 'working' : waiting ? 'queued' : failed ? 'failed' : 'review',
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
      return {
        onQueueState: (state, seq) => {
          if (state === 'running') activeFollowups.current.add(workerId);
          patch((m) => ({
            ...m,
            state: state === 'running' ? 'streaming' : 'queued',
            note: undefined,
            lastSeq: seq ?? m.lastSeq,
          }));
        },
        onSession: (resume, seq) => {
          patchWorker(workerId, { resume });
          patch((m) => ({ ...m, lastSeq: seq ?? m.lastSeq }));
        },
        onDelta: (text, seq) =>
          patch((m) => ({
            ...m,
            text: m.text + text,
            state: 'streaming',
            note: undefined,
            lastSeq: seq ?? m.lastSeq,
          })),
        onToolCall: (name, phase, seq) => {
          if (phase === 'start')
            patch((m) => ({
              ...m,
              state: 'streaming',
              lastSeq: seq ?? m.lastSeq,
              tools: [...(m.tools ?? []), { name, afterChars: m.text.length }],
            }));
        },
        onCodeResult: (diff, branch, mode, movedFrom, seq) => {
          patchWorker(workerId, { diff, branch });
          patch((m) => ({ ...m, diff, branch, mode, movedFrom, lastSeq: seq ?? m.lastSeq }));
        },
        onApproval: (approval, seq) =>
          patch((m) => ({
            ...m,
            lastSeq: seq ?? m.lastSeq,
            approvals: [...(m.approvals ?? []).filter((a) => a.id !== approval.id), approval],
          })),
        onApprovalResolved: (id, seq) =>
          patch((m) => ({
            ...m,
            lastSeq: seq ?? m.lastSeq,
            approvals: m.approvals?.filter((a) => a.id !== id),
          })),
        onDone: (full, meta) => {
          settled();
          if (meta.sessionId) patchWorker(workerId, { resume: meta.sessionId });
          patch((m) => ({
            ...m,
            text: full || m.text,
            log: workingLogText(m.log ?? m.text, full || m.text),
            state: 'done',
            note: undefined,
            approvals: undefined,
          }));
        },
        onCancelled: (action) => {
          settled();
          patch((m) => ({ ...m, state: 'cancelled', approvals: undefined }), action);
        },
        onInterrupted: (note) => patch((m) => interruptTurn(m, note)),
        onGaveUp: () => {
          settled();
          patch((m) => ({ ...m, state: 'incomplete' }));
        },
        onError: (note) => {
          settled();
          patch((m) => ({ ...m, state: 'error', note, approvals: undefined }));
        },
      };
    },
    [patchWorker]
  );

  const recoverWorkerTurns = React.useCallback(() => {
    const client = getSharedRoomClient();
    if (!client?.availability('pull').canSend) return;
    for (const [workerId, lane] of Object.entries(stateRef.current.workers)) {
      for (const message of lane.messages) {
        if (
          message.role !== 'lucid' ||
          !message.requestId ||
          !['sending', 'queued', 'streaming', 'interrupted'].includes(message.state ?? '')
        )
          continue;
        client.pull(
          message.requestId,
          message.lastSeq ?? 0,
          workerTurnCallbacks(workerId, message.id)
        );
      }
    }
  }, [workerTurnCallbacks]);
  React.useEffect(() => {
    recoverWorkerTurns();
  }, [computerPresence, roomStatus, hydrated, recoverWorkerTurns]);
  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active') recoverWorkerTurns();
      if (status === 'background' && hydratedRef.current)
        void saveFleet({ workers: stateRef.current.workers });
    });
    return () => subscription.remove();
  }, [recoverWorkerTurns]);

  const sendToWorker = React.useCallback(
    (repoId: string, workerId: string, prompt: string, resendId?: string) => {
      const client = getSharedRoomClient();
      const lane = stateRef.current.workers[workerId];
      if (!client || !lane || !prompt.trim()) return;
      const available = client.availability('code', sessionProvider(lane.resume));
      if (!available.canSend || !client.availability('turn-queue').canSend) {
        restoreRejectedDraft(`worker:${workerId}`, { text: prompt });
        Alert.alert(
          available.canSend ? 'Computer update required' : available.title,
          available.canSend
            ? 'Update Lucidity on your computer to queue messages.'
            : available.detail
        );
        return;
      }
      const messageId = uuidv7();
      const previous = lane.messages.findLast(
        (m) =>
          m.role === 'lucid' &&
          m.requestId &&
          ['sending', 'queued', 'streaming', 'interrupted'].includes(m.state ?? '')
      );
      // A spawned worker's parent owns integration too. Wait for it before touching that worktree.
      const afterRequestId =
        submittedRef.current[workerId]?.requestId ??
        (previous?.requestId === workerId ? lane.conductId : previous?.requestId) ??
        (!lane.resume ? lane.conductId : undefined);
      const cb = workerTurnCallbacks(workerId, messageId);
      const draftAccount = useComputerDraftStore.getState().account;
      const requestId = client.code(
        repoId,
        prompt,
        {
          ...cb,
          onError: (error) => {
            restoreRejectedDraft(`worker:${workerId}`, { text: prompt }, draftAccount);
            cb.onError(error);
          },
        },
        lane.resume,
        undefined,
        undefined,
        undefined,
        workerId,
        afterRequestId
      );
      submittedRef.current[workerId] = { requestId, messageId };
      setState((s) =>
        s.workers[workerId]
          ? {
              ...s,
              workers: {
                ...s.workers,
                [workerId]: {
                  ...s.workers[workerId],
                  messages: [
                    ...s.workers[workerId].messages.map((m) =>
                      m.id === resendId ? { ...m, resent: true } : m
                    ),
                    { id: uuidv7(), role: 'user', text: prompt },
                    { id: messageId, role: 'lucid', text: '', state: 'sending', requestId },
                  ],
                },
              },
            }
          : s
      );
    },
    [workerTurnCallbacks]
  );

  const dropQueued = React.useCallback(async (workerId: string, id: string) => {
    const message = stateRef.current.workers[workerId]?.messages.find(
      (m) => m.id === id && m.state === 'queued'
    );
    const client = getSharedRoomClient();
    if (!client || !message?.requestId)
      throw new Error('This message is no longer queued or your computer is disconnected.');
    await client.controlQueued(message.requestId, 'cancel');
  }, []);

  /**
   * Take a worker off the board — the undo behind a misrouted message, and the long-press
   * "Delete Worker" on its card. Stops whatever it has in flight first, so a worker deleted
   * mid-run doesn't keep coding on the Mac after it's gone from the board. Both ids matter: a
   * steered worker is stopped by its chat turn, a spawned one only by the conduct turn that runs
   * it. Its branch/worktree are left for the daemon to reclaim.
   */
  const removeWorker = React.useCallback((workerId: string) => {
    activeFollowups.current.delete(workerId);
    delete submittedRef.current[workerId];
    const client = getSharedRoomClient();
    const lane = stateRef.current.workers[workerId];
    for (const message of lane?.messages ?? []) {
      if (message.requestId && ['sending', 'queued'].includes(message.state ?? ''))
        void client?.controlQueued(message.requestId, 'cancel').catch(() => {});
    }
    if (lane?.turnId) client?.stop(lane.turnId);
    if (lane?.conductId) client?.stop(lane.conductId);
    client?.unsubscribeWorker(workerId);
    setState((s) => {
      if (!s.workers[workerId]) return s;
      const workers = { ...s.workers };
      delete workers[workerId];
      return { ...s, workers };
    });
  }, []);

  /** Stop a worker's in-flight chat turn (design-first). Its onCancelled settles the lane. */
  const stopWorker = React.useCallback((workerId: string) => {
    const client = getSharedRoomClient();
    const lane = stateRef.current.workers[workerId];
    if (!client || !lane) return;
    client.stop(lane.turnId ?? workerId);
  }, []);

  /** Stop the whole fleet (auto run / integrate) — cancels the conduct turn, which makes the
   *  daemon bail before integration. */
  const stopFleet = React.useCallback(() => {
    const client = getSharedRoomClient();
    const id = stateRef.current.conductTurnId;
    if (!client || !id) return;
    client.stop(id);
    setState((s) => ({ ...s, phase: s.phase === 'running' ? 'done' : s.phase }));
  }, []);

  const steerQueued = React.useCallback(async (workerId: string, id: string) => {
    if (steeringRef.current.has(workerId)) return;
    const lane = stateRef.current.workers[workerId];
    const message = lane?.messages.find((m) => m.id === id && m.state === 'queued');
    const client = getSharedRoomClient();
    const active = lane?.messages.findLast((m) => m.role === 'lucid' && m.state === 'streaming');
    if (!client || !message?.requestId || !active?.requestId)
      throw new Error('This worker has no running turn.');
    steeringRef.current.set(workerId, id);
    try {
      await client.controlQueued(message.requestId, 'steer', active.requestId);
    } finally {
      steeringRef.current.delete(workerId);
    }
  }, []);

  const reset = React.useCallback(() => {
    activeFollowups.current.clear();
    submittedRef.current = {};
    setState(INITIAL);
  }, []);

  return {
    state,
    dropQueued,
    spawn,
    sendToWorker,
    steerQueued,
    removeWorker,
    stopWorker,
    stopFleet,
    reset,
  };
}
