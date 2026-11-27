import type { ConnectionView, Snapshot } from './protocol';
import { CONTROL_UNAVAILABLE_MESSAGE, errorText } from './errorText';
import { NoticeDiagnostics } from './noticeDiagnostics';

export type NoticeKind = 'computer-update' | 'computer-offline' | 'control' | 'activity-read' | 'activity-update' | 'action' | 'background';
export interface Notice {
  id: number; key: string; kind: NoticeKind; message: string; workspaceId?: string;
  dismissed: boolean; condition: boolean; failedAction: boolean;
  visibleAt: number; recoveredAt?: number;
  action?: { label: string; run: () => void; disabled?: boolean };
  /** Background failures only: how often this one has repeated in the current window. */
  repeats?: number; windowStartedAt?: number;
}
const updateMessage = 'Computer update in progress; new work is paused';
export function computerIssue(error: unknown, code?: string): NoticeKind | undefined {
  const message = errorText(error);
  if (code === 'daemon_updating' || message === updateMessage) return 'computer-update';
  if (code === 'computer_offline' || ['Your paired computer is offline. Your work has not been sent.', 'Your computer is unavailable. Your request has not been sent.'].includes(message)) return 'computer-offline';
  if (message === CONTROL_UNAVAILABLE_MESSAGE) return 'control';
  return undefined;
}
const computerKinds = new Set<NoticeKind>(['computer-update', 'computer-offline']);
export const NOTICE_GRACE_MS = 2500;
export const NOTICE_RECOVERY_MS = 5000;
/** A background failure the person didn't cause is recorded quietly. It becomes a notice only
 * when the same failure keeps coming back, because the polls and refreshes retry on their own. */
export const BACKGROUND_REPEATS = 3;
export const BACKGROUND_WINDOW_MS = 120_000;

/** One episode per issue/scope. Dismissal hides an episode, not its recovery tracking.
 * Time alone never resolves a condition: a successful probe/read must come first. */
export class WorkbenchNotices {
  private items: Notice[] = [];
  private nextId = 0;
  private identity?: string;
  private account?: string;
  private workspaces?: Set<string>;
  private controlling = false;
  private online = false;
  private wasOnline = false;
  private generation = 0;
  private failures = 0;
  private listeners = new Set<() => void>();
  private visible: Notice[] = [];
  readonly diagnostics: NoticeDiagnostics;
  constructor(private now = Date.now) { this.diagnostics = new NoticeDiagnostics(now); }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.visible;
  private publish() {
    this.visible = this.items.filter(item => !item.dismissed && item.visibleAt <= this.now());
    for (const listener of this.listeners) listener();
  }
  private upsert(input: Omit<Notice, 'id' | 'dismissed'>, occurrence = false) {
    const existing = this.items.find(item => item.key === input.key);
    if (existing) {
      Object.assign(existing, input, { visibleAt: Math.min(existing.visibleAt, input.visibleAt),
        failedAction: existing.failedAction || input.failedAction, dismissed: existing.dismissed && !input.failedAction, recoveredAt: undefined });
    } else this.items.push({ ...input, id: ++this.nextId, dismissed: false });
    if (existing?.failedAction && existing.condition && existing.kind === 'computer-update') existing.message = `${updateMessage}. The requested action was not sent; try it again when ready.`;
    else if (!existing && input.failedAction && input.kind === 'computer-update') this.items[this.items.length - 1].message += '. The requested action was not sent; try it again when ready.';
    const item = existing ?? this.items[this.items.length - 1];
    if (!existing || occurrence) this.diagnostics.occurrence(item.id, item.kind, item.workspaceId ? 'worktree' : computerKinds.has(item.kind) || item.kind === 'control' ? 'computer' : 'app');
    this.publish();
  }
  report = (error: unknown, workspaceId?: string, options: { background?: boolean; code?: string; settled?: boolean } = {}) => {
    const message = errorText(error);
    if (!message) { for (const item of this.items) this.diagnostics.event(item.id, 'dismissedAt'); this.items = []; this.publish(); return; }
    if (workspaceId && this.workspaces && !this.workspaces.has(workspaceId)) return;
    const kind = computerIssue(error, options.code) ?? (options.background && ['Connection interrupted.', 'Could not connect to Lucidity.', 'Connection timed out.'].includes(message)
      ? 'computer-offline' : options.background ? 'background' : 'action');
    const computer = computerKinds.has(kind) || kind === 'control';
    if (computer) { this.failures++; this.invalidateComputerRecovery(); }
    const failedAction = !options.background;
    if (kind === 'background') {
      const key = JSON.stringify([kind, workspaceId, message]), now = this.now();
      const existing = this.items.find(item => item.key === key);
      const fresh = existing?.windowStartedAt === undefined || now - existing.windowStartedAt > BACKGROUND_WINDOW_MS;
      const repeats = fresh ? 1 : (existing!.repeats ?? 1) + 1;
      this.upsert({ key, kind, message, workspaceId, condition: false, failedAction: false, repeats,
        windowStartedAt: fresh ? now : existing!.windowStartedAt, visibleAt: options.settled || repeats >= BACKGROUND_REPEATS ? now : Infinity }, true);
      return;
    }
    this.upsert({ key: computer ? kind : JSON.stringify([kind, workspaceId, message]), kind,
      message: kind === 'control' && this.controlling ? 'The request was blocked before reaching your computer. Please try again.'
        : kind === 'computer-update' ? updateMessage : kind === 'computer-offline' && options.background ? 'Reconnecting to your computer…' : message,
      workspaceId: computer ? undefined : workspaceId,
      condition: computer && !(kind === 'control' && this.controlling), failedAction,
      visibleAt: this.now() + (options.background && computer ? NOTICE_GRACE_MS : 0) }, true);
  };
  condition = (kind: 'activity-read' | 'activity-update', workspaceId: string, episode: string, message: string,
    action?: Notice['action'], occurrence = false) => {
    const key = JSON.stringify([kind, workspaceId, episode]);
    this.items = this.items.filter(item => {
      const keep = item.kind !== kind || item.workspaceId !== workspaceId || item.key === key;
      if (!keep) this.diagnostics.event(item.id, 'scopeEndedAt');
      return keep;
    });
    this.upsert({ key, kind, workspaceId, message, condition: true, failedAction: false, action,
      visibleAt: this.now() + (kind === 'activity-read' ? NOTICE_GRACE_MS : 0) }, occurrence);
  };
  pauseActivity = (workspaceId: string) => {
    for (const item of this.items) if (item.workspaceId === workspaceId && item.kind.startsWith('activity-') && item.action)
      item.action = { ...item.action, disabled: true };
    this.publish();
  };
  resolve = (kind: NoticeKind, workspaceId?: string) => {
    for (const item of this.items) if (item.kind === kind && item.workspaceId === workspaceId && item.condition) {
      this.diagnostics.event(item.id, 'recoveredAt');
      // Background recovery never confirms a rejected user action.
      if (item.failedAction) {
        item.condition = false; item.recoveredAt = undefined; item.key = `blocked-action:${item.id}`; item.kind = 'action';
        item.message = 'The request was blocked before reaching your computer. Please try it again.';
      } else this.items = this.items.filter(other => other !== item);
    }
    this.publish();
  };
  dismiss = (id: number) => {
    const item = this.items.find(item => item.id === id);
    if (!item) return;
    this.diagnostics.event(item.id, 'dismissedAt');
    if (item.condition || item.kind === 'background') item.dismissed = true;
    else this.items = this.items.filter(other => other !== item);
    this.publish();
  };
  connection = (view: ConnectionView) => {
    const account = view.auth === 'signed-in' ? view.account?.id : undefined;
    const identity = account && view.presence?.computer?.id ? JSON.stringify([account, view.presence.computer.id]) : undefined;
    if (view.auth !== 'signed-in' || (this.account && account !== this.account) || (identity && this.identity && identity !== this.identity)) {
      this.diagnostics.clear();
      this.items = []; this.workspaces = undefined; this.generation++; this.wasOnline = false;
    }
    this.account = account;
    if (identity) this.identity = identity;
    const online = view.auth === 'signed-in' && view.connected && !!view.presence?.daemonConnected && view.workReady !== false;
    if (online !== this.online) {
      this.generation++; this.online = online;
      const incident = this.items.find(item => item.kind === 'computer-offline');
      if (!online && incident) this.diagnostics.occurrence(incident.id, incident.kind, 'computer');
    }
    if (!online) this.probeFailed(this.probeToken());
    if (!online && this.wasOnline && !this.items.some(item => item.kind === 'computer-offline')) {
      this.upsert({ key: 'computer-offline', kind: 'computer-offline', message: 'Reconnecting to your computer…',
        condition: true, failedAction: false, visibleAt: this.now() + NOTICE_GRACE_MS });
    }
    this.wasOnline ||= online;
    this.controlling = online && view.presence?.readOnly === false;
    if (this.controlling) this.resolve('control');
    this.publish();
  };
  updateSnapshot = (snapshot: Snapshot) => {
    this.workspaces = new Set(snapshot.workspaces.map(workspace => workspace.id));
    this.items = this.items.filter(item => {
      const keep = !item.workspaceId || this.workspaces!.has(item.workspaceId);
      if (!keep) this.diagnostics.event(item.id, 'scopeEndedAt');
      return keep;
    });
    this.publish();
  };
  /** Captured before a real read, rejected after a later failure/identity change. */
  probeToken = () => `${this.generation}:${this.failures}`;
  needsProbe = () => this.online && this.items.some(item => computerKinds.has(item.kind) && item.condition);
  probeFailed = (token: string) => {
    if (token !== this.probeToken()) return;
    this.invalidateComputerRecovery();
    this.publish();
  };
  private invalidateComputerRecovery() {
    for (const item of this.items) if (computerKinds.has(item.kind)) {
      item.recoveredAt = undefined;
      if (item.visibleAt === Infinity) item.visibleAt = this.now() + NOTICE_GRACE_MS;
    }
  }
  recovered = (token: string) => {
    if (!this.online || token !== this.probeToken()) return;
    for (const item of this.items) if (computerKinds.has(item.kind) && item.condition) {
      // A brief interruption never needs to become a toast during the settling window.
      if (item.visibleAt > this.now()) item.visibleAt = Infinity;
      item.recoveredAt ??= this.now();
    }
    this.publish();
  };
  tick = () => {
    // A quiet background failure that stopped repeating has recovered on its own.
    for (const item of this.items) if (item.kind === 'background' && item.visibleAt === Infinity &&
      this.now() - (item.windowStartedAt ?? 0) > BACKGROUND_WINDOW_MS) {
      this.diagnostics.event(item.id, 'recoveredAt');
      this.items = this.items.filter(other => other !== item);
    }
    for (const item of this.items) if (item.recoveredAt !== undefined && this.now() - item.recoveredAt >= NOTICE_RECOVERY_MS)
      this.resolve(item.kind, item.workspaceId);
    if (this.items.some(item => !item.dismissed && item.visibleAt <= this.now() && !this.visible.includes(item))) this.publish();
  };
}
