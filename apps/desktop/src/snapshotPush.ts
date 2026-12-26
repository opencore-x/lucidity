import type { HostEvent, Snapshot, Workspace } from './protocol.js';

/**
 * Main process half. A push carries only the worktrees that changed, because the preload bridge
 * deep-copies everything it is given into the window, and every worktree's transcript together is
 * megabytes. Worktrees are compared as text so that a change made in place is still seen.
 */
export function snapshotPushes() {
  let sent: Map<string, string> | undefined, sequence = 0;
  return {
    /** The next push is whole again. */
    reset() { sent = undefined; },
    next(snapshot: Snapshot): HostEvent {
      const previous = sent;
      const current = new Map(snapshot.workspaces.map(item => [item.id, JSON.stringify(item)]));
      sent = current;
      sequence++;
      if (!previous) return { type: 'snapshot', snapshot, sequence };
      return { type: 'snapshotChanges', sequence, order: [...current.keys()],
        snapshot: { ...snapshot, workspaces: snapshot.workspaces.filter(item => previous.get(item.id) !== current.get(item.id)) } };
    },
  };
}

/**
 * Window half: listeners still receive whole snapshots, and an unchanged worktree keeps its object.
 * A window that missed a push, after a reload for instance, asks for a whole one.
 */
export function wholeSnapshots(connect: (listener: (event: HostEvent) => void) => () => void,
  resend: () => Promise<unknown>) {
  return (listener: (event: HostEvent) => void) => {
    let last: { sequence: number; workspaces: Map<string, Workspace> } | undefined;
    let asked = false;
    const keep = (sequence: number, workspaces: Workspace[]) => {
      last = { sequence, workspaces: new Map(workspaces.map(item => [item.id, item])) };
    };
    return connect(event => {
      if (event.type === 'snapshot' && event.sequence !== undefined) keep(event.sequence, event.snapshot.workspaces);
      if (event.type !== 'snapshotChanges') return listener(event);
      const kept = last?.sequence === event.sequence - 1 ? last.workspaces : undefined;
      const changed = new Map(event.snapshot.workspaces.map(item => [item.id, item]));
      const workspaces = kept && event.order.map(id => changed.get(id) ?? kept.get(id));
      if (!workspaces?.every(item => item !== undefined)) {
        if (!asked) {
          asked = true;
          void resend().catch(() => {}).finally(() => { asked = false; });
        }
        return;
      }
      keep(event.sequence, workspaces);
      listener({ type: 'snapshot', snapshot: { ...event.snapshot, workspaces } });
    });
  };
}
