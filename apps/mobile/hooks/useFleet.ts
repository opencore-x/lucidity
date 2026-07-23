import * as React from 'react';
import { uuidv7 } from 'uuidv7';
import type { FleetPlan, WorkerStatus } from '@lucidity/shared';
import { getSharedRoomClient, type AskCallbacks } from '@/lib/roomClient';
import { clampTitle } from '@/hooks/fleetLead';
import type { AskMessage } from '@/hooks/useLucidAsk';

/**
 * The workers running on one repo. Kept OUT of the giant useLucidAsk provider — it borrows the
 * shared room client and drives the `conduct` protocol itself.
 *
 * State is keyed by repo (like useLucidAsk's `sessions[activeRepo]`): the Code screen stays mounted
 * across repo switches, so a single flat map would show one repo's board under another's. Each repo
 * gets its own `FleetState`; `useFleet(activeRepo)` returns that repo's slice. Worker frames still
 * route by globally-unique `workerId`, so the per-worker patchers just find the owning repo bucket.
 *
 * Lanes accumulate: each message at the board `spawn()`s another worker (a one-worker `conduct
 * run` that delivers its own PR), and `sendToWorker()` steers one you've drilled into. A worker's
 * frames arrive two ways — a spawn streams under `requestId === workerId` (subscribed here), a
 * steer under its own `code` turn's id — and both land in the same lane.
 */

export type FleetPhase = 'idle' | 'running' | 'done' | 'error';

export interface WorkerLane {
  workerId: string;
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
  /** This worker's own PR once delivered (per-feature delivery); `prError` if it couldn't open. */
  prUrl?: string;
  prError?: string;
  /** A `deliver()` turn is in flight for this worker. */
  delivering?: boolean;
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

/** Find the repo bucket that owns a worker. Worker ids are globally-unique uuidv7, so this is
 *  unambiguous — it lets the per-worker patchers stay repo-agnostic (a frame carries only a
 *  workerId, not the repo it was spawned on). */
function repoOfWorker(byRepo: Record<string, FleetState>, workerId: string): string | undefined {
  for (const rid in byRepo) if (byRepo[rid]!.workers[workerId]) return rid;
  return undefined;
}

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

export function useFleet(activeRepo: string | null | undefined) {
  const [byRepo, setByRepo] = React.useState<Record<string, FleetState>>({});
  const byRepoRef = React.useRef(byRepo);
  byRepoRef.current = byRepo;
  const state = (activeRepo ? byRepo[activeRepo] : undefined) ?? INITIAL;

  const patchWorker = React.useCallback((id: string, patch: Partial<WorkerLane>) => {
    setByRepo((all) => {
      const rid = repoOfWorker(all, id);
      if (!rid) return all;
      const fs = all[rid]!;
      return {
        ...all,
        [rid]: { ...fs, workers: { ...fs.workers, [id]: { ...fs.workers[id]!, ...patch } } },
      };
    });
  }, []);

  // Apply `fn` to a worker's last lucid message — where a running turn's text/tools/diff/state land.
  const patchLastLucid = React.useCallback((id: string, fn: (m: AskMessage) => AskMessage) => {
    setByRepo((all) => {
      const rid = repoOfWorker(all, id);
      if (!rid) return all;
      const fs = all[rid]!;
      const lane = fs.workers[id]!;
      const msgs = lane.messages;
      let li = -1;
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i]!.role === 'lucid') {
          li = i;
          break;
        }
      }
      if (li < 0) return all;
      const next = msgs.slice();
      next[li] = fn(next[li]!);
      return {
        ...all,
        [rid]: { ...fs, workers: { ...fs.workers, [id]: { ...lane, messages: next } } },
      };
    });
  }, []);

  // Open a new turn on a worker: the user's prompt, then a fresh streaming lucid message the reply
  // fills in. Mirrors useLucidAsk.runTurn so worker chats render identically to the in-place chat.
  const pushTurn = React.useCallback((id: string, userText: string) => {
    const userId = uuidv7();
    const lucidId = uuidv7();
    setByRepo((all) => {
      const rid = repoOfWorker(all, id);
      if (!rid) return all;
      const fs = all[rid]!;
      const lane = fs.workers[id]!;
      return {
        ...all,
        [rid]: {
          ...fs,
          workers: {
            ...fs.workers,
            [id]: {
              ...lane,
              messages: [
                ...lane.messages,
                { id: userId, role: 'user', text: userText },
                { id: lucidId, role: 'lucid', text: '', state: 'streaming' },
              ],
            },
          },
        },
      };
    });
  }, []);

  const appendDelta = React.useCallback((id: string, t: string) => {
    setByRepo((all) => {
      const rid = repoOfWorker(all, id);
      if (!rid) return all;
      const fs = all[rid]!;
      const lane = fs.workers[id]!;
      const msgs = lane.messages;
      let li = -1;
      for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i]!.role === 'lucid') {
          li = i;
          break;
        }
      }
      if (li < 0) return all;
      const next = msgs.slice();
      const text = next[li]!.text + t;
      next[li] = { ...next[li]!, text };
      return {
        ...all,
        [rid]: {
          ...fs,
          workers: {
            ...fs.workers,
            [id]: { ...lane, messages: next, detail: lastLine(text)?.slice(0, 90) ?? lane.detail },
          },
        },
      };
    });
  }, []);

  // Frames for a worker's OWN stream (requestId === workerId): deltas append to its last lucid
  // message, a tool anchors to it, the result carries the diff (both on the message, for the chat
  // bubble, and on the lane, for the board card's "scoped only" check).
  const autoWorkerCb = React.useCallback(
    (id: string): AskCallbacks => ({
      onDelta: (t) => appendDelta(id, t),
      onToolCall: (name, phase) => {
        if (phase === 'start') {
          patchLastLucid(id, (m) => ({
            ...m,
            tools: [...(m.tools ?? []), { name, afterChars: m.text.length }],
          }));
          patchWorker(id, { detail: toolVerb(name) });
        }
      },
      onCodeResult: (diff, branch) => {
        patchWorker(id, { diff, branch });
        patchLastLucid(id, (m) => ({ ...m, diff, branch }));
      },
      onDone: () => {},
      onCancelled: () => {},
      onError: () => {},
    }),
    [appendDelta, patchLastLucid, patchWorker],
  );

  // Incremental: add ONE more worker to the running fleet WITHOUT resetting the others — fires a
  // one-worker auto run that delivers its own PR. This is "keep telling Lucid what you want": each
  // call spins up another agent in parallel. Because per-feature delivery makes workers fully
  // independent, a spawn is just a run with a single-worker plan; the lanes accumulate here.
  const spawn = React.useCallback(
    (repoId: string, brief: string, title?: string): string | null => {
      const client = getSharedRoomClient();
      if (!client) {
        setByRepo((all) => ({
          ...all,
          [repoId]: { ...(all[repoId] ?? INITIAL), phase: 'error', error: 'Not connected to Lucid.' },
        }));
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
            mergeOrder: Object.keys(byRepoRef.current[repoId]?.workers ?? {}).length + 1,
          },
        ],
      };
      setByRepo((all) => {
        const prev = all[repoId] ?? INITIAL;
        return {
          ...all,
          [repoId]: {
            ...prev,
            phase: 'running',
            repoId,
            workers: {
              ...prev.workers,
              [workerId]: {
                workerId,
                title: laneTitle,
                brief: trimmed,
                status: 'working',
                messages: [
                  { id: briefMsgId, role: 'user', text: trimmed },
                  { id: replyMsgId, role: 'lucid', text: '', state: 'streaming' },
                ],
              },
            },
            result: undefined,
          },
        };
      });
      const cb: AskCallbacks = {
        onDelta: () => {},
        onDone: () => {},
        onError: (m) => {
          patchWorker(workerId, { status: 'failed', detail: m });
          patchLastLucid(workerId, (msg) => ({ ...msg, state: 'error', note: m }));
        },
        onFleetPlan: (p) => {
          for (const pw of p.workers) client.subscribeWorker(pw.workerId, autoWorkerCb(pw.workerId));
        },
        onWorkerStatus: (wid, status, meta) => {
          patchWorker(wid, {
            status,
            ...(meta.detail ? { detail: meta.detail } : {}),
            ...(meta.diffStat ? { diffStat: meta.diffStat } : {}),
          });
          // The spawned worker's turn settles via status (it has no onDone) — close its streaming
          // lucid bubble when it leaves 'working'.
          if (status !== 'working') {
            patchLastLucid(wid, (msg) => ({ ...msg, state: status === 'failed' ? 'error' : 'done' }));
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
      setByRepo((all) => ({
        ...all,
        [repoId]: { ...(all[repoId] ?? INITIAL), conductTurnId: id },
      }));
      return workerId;
    },
    [autoWorkerCb, patchWorker, patchLastLucid],
  );

  // Steer a worker by drilling into its chat and talking to it. Continues its Claude session
  // (resume) so it's a real conversation, in its own fleet/<repo>/<workerId> worktree; its frames
  // come back on the code turn's own id.
  const sendToWorker = React.useCallback(
    (repoId: string, workerId: string, prompt: string) => {
      const client = getSharedRoomClient();
      if (!client) return;
      const resume = byRepoRef.current[repoId]?.workers[workerId]?.resume;
      patchWorker(workerId, { status: 'working', sending: true, detail: undefined });
      pushTurn(workerId, prompt); // a real user bubble + a fresh streaming lucid bubble
      const cb: AskCallbacks = {
        onDelta: (t) => appendDelta(workerId, t),
        onToolCall: (name, phase) => {
          if (phase === 'start') {
            patchLastLucid(workerId, (m) => ({
              ...m,
              tools: [...(m.tools ?? []), { name, afterChars: m.text.length }],
            }));
            patchWorker(workerId, { detail: toolVerb(name) });
          }
        },
        onCodeResult: (diff, branch) => {
          patchWorker(workerId, { diff, branch });
          patchLastLucid(workerId, (m) => ({ ...m, diff, branch }));
        },
        onDone: (_full, meta) => {
          patchWorker(workerId, {
            status: 'review',
            sending: false,
            turnId: undefined,
            detail: undefined,
            ...(meta.sessionId ? { resume: meta.sessionId } : {}),
          });
          patchLastLucid(workerId, (m) => ({ ...m, state: 'done' }));
        },
        onCancelled: () => {
          patchWorker(workerId, { sending: false, status: 'review', turnId: undefined });
          patchLastLucid(workerId, (m) => ({ ...m, state: 'cancelled' }));
        },
        onError: (m) => {
          patchWorker(workerId, { status: 'failed', sending: false, turnId: undefined, detail: m });
          patchLastLucid(workerId, (msg) => ({ ...msg, state: 'error', note: m }));
        },
      };
      const turnId = client.code(repoId, prompt, cb, resume, undefined, undefined, undefined, workerId);
      patchWorker(workerId, { turnId });
    },
    [appendDelta, patchWorker, pushTurn, patchLastLucid],
  );

  /**
   * Deliver ONE worker as its own PR, on demand.
   *
   * A spawn delivers itself: `run` ends by opening the worker's PR. But a worker you had to STEER
   * — its spawn died on a dropped socket, or it stopped to ask something and you talked it the
   * rest of the way — never reaches that tail, because a steer is a plain `code` turn. Its commits
   * would sit on `fleet/<repo>/<workerId>` with no way out of the app. This runs the daemon's
   * `integrate` phase against a one-worker plan: the same openFleetPr + worktree reclaim the auto
   * path uses, just triggered by you instead of by the end of a run.
   */
  const deliver = React.useCallback(
    (repoId: string, workerId: string) => {
      const client = getSharedRoomClient();
      const lane = byRepoRef.current[repoId]?.workers[workerId];
      if (!client || !lane || lane.delivering) return;
      patchWorker(workerId, { delivering: true, prError: undefined });
      const plan: FleetPlan = {
        goal: lane.title,
        workers: [
          { workerId, title: lane.title, brief: lane.brief, ownedPaths: [], mergeOrder: 1 },
        ],
      };
      const cb: AskCallbacks = {
        onDelta: () => {},
        onWorkerPr: (wid, meta) =>
          patchWorker(wid, {
            ...(meta.url ? { prUrl: meta.url } : {}),
            ...(meta.error ? { prError: meta.error } : {}),
          }),
        onWorkerStatus: (wid, status) => patchWorker(wid, { status }),
        onDone: () => patchWorker(workerId, { delivering: false }),
        onCancelled: () => patchWorker(workerId, { delivering: false }),
        onError: (m) => patchWorker(workerId, { delivering: false, prError: m }),
      };
      // ephemeral: delivering an existing worker must not mint another task graph.
      const id = client.conduct(repoId, 'integrate', lane.title, cb, plan, undefined, true);
      setByRepo((all) => ({
        ...all,
        [repoId]: { ...(all[repoId] ?? INITIAL), conductTurnId: id },
      }));
    },
    [patchWorker],
  );

  /**
   * Take a worker off the board — the undo behind a misrouted message. Stops whatever it has in
   * flight first, so a worker spawned a second ago on the wrong intent doesn't keep coding after
   * you've said "no, put that on Reports". Its branch/worktree are left for the daemon to reclaim;
   * a worker corrected this fast has nothing on them yet.
   */
  const removeWorker = React.useCallback((workerId: string) => {
    const client = getSharedRoomClient();
    const rid = repoOfWorker(byRepoRef.current, workerId);
    if (!rid) return;
    const lane = byRepoRef.current[rid]!.workers[workerId];
    if (lane?.turnId) client?.stop(lane.turnId);
    setByRepo((all) => {
      const fs = all[rid];
      if (!fs?.workers[workerId]) return all;
      const workers = { ...fs.workers };
      delete workers[workerId];
      return { ...all, [rid]: { ...fs, workers } };
    });
  }, []);

  /** Stop a worker's in-flight chat turn (design-first). Its onCancelled settles the lane. */
  const stopWorker = React.useCallback((workerId: string) => {
    const client = getSharedRoomClient();
    const rid = repoOfWorker(byRepoRef.current, workerId);
    const lane = rid ? byRepoRef.current[rid]!.workers[workerId] : undefined;
    if (!client || !lane?.turnId) return;
    client.stop(lane.turnId);
  }, []);

  /** Stop the whole fleet (auto run / integrate) on the active repo — cancels its conduct turn,
   *  which makes the daemon bail before integration. */
  const stopFleet = React.useCallback(() => {
    const client = getSharedRoomClient();
    if (!client || !activeRepo) return;
    const id = byRepoRef.current[activeRepo]?.conductTurnId;
    if (!id) return;
    client.stop(id);
    setByRepo((all) => {
      const fs = all[activeRepo];
      if (!fs) return all;
      return { ...all, [activeRepo]: { ...fs, phase: fs.phase === 'running' ? 'done' : fs.phase } };
    });
  }, [activeRepo]);

  /** Clear the active repo's board. */
  const reset = React.useCallback(() => {
    if (!activeRepo) return;
    setByRepo((all) => {
      if (!all[activeRepo]) return all;
      const next = { ...all };
      delete next[activeRepo];
      return next;
    });
  }, [activeRepo]);

  return {
    state,
    spawn,
    sendToWorker,
    deliver,
    removeWorker,
    stopWorker,
    stopFleet,
    reset,
  };
}
