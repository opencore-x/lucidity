import type { ConnectionView, Message, Snapshot, Workspace } from './protocol.js';

const maxSnapshotLength = 750_000;
const maxWorkspaces = 24;
const maxMessages = 80;

export const offlineCodeKey = (account: string, computer: string) => `desktop-code-cache:${JSON.stringify([account, computer])}`;

export function computerIsAway(connection: ConnectionView) {
  return !connection.connected || !connection.presence?.daemonConnected;
}

export function computerOwnsWorkspace(id: string, account: string, computer?: string) {
  if (!id.startsWith('remote:') || !computer) return false;
  try {
    const payload = atob(id.slice(7).replaceAll('-', '+').replaceAll('_', '/'));
    const [identity] = JSON.parse(new TextDecoder().decode(Uint8Array.from(payload, char => char.charCodeAt(0))));
    return identity === JSON.stringify([account, computer]);
  } catch { return false; }
}

function settledText(message: Message): Message {
  return {
    id: message.id, role: message.role, text: message.text.slice(0, 16_000), provider: message.provider, at: message.at,
  };
}

function readOnlyConversation(workspace: Workspace): Workspace {
  const { id, name, shortName, repoId, workerId, branch, baseBranch, isolated, provider, permissionMode, model,
    effort, repoHtmlUrl, mode, opened, conversationRevision } = workspace;
  const messages = workspace.messages.filter(message => !message.delivery && !message.live &&
    !message.shell && !!message.text).slice(-maxMessages).map(settledText);
  return {
    id, name, shortName, repoId, workerId, branch, baseBranch, isolated, provider, permissionMode, model,
    effort, repoHtmlUrl, mode, opened, conversationRevision, messages,
    path: '', repoPath: '', baseSha: '', runCommand: '', sessions: {},
    queue: [], queuePaused: false, status: 'idle', writable: false, canSend: false, canQueue: false,
  };
}

/** Build a bounded, read-only view for an authenticated desktop's pairing. */
export function savedCodeSnapshot(source: Snapshot): string | undefined {
  if (!source.workReady || source.restoringWorkspaces) return;
  const open = source.workspaces.filter(workspace => workspace.opened !== false || workspace.id === source.activeId);
  const selected = open.find(workspace => workspace.id === source.activeId);
  const workspaces = [...(selected ? [selected] : []), ...open.filter(workspace => workspace !== selected)]
    .slice(0, maxWorkspaces).map(readOnlyConversation);
  const snapshot: Snapshot = { version: 1, activeId: source.activeId, workspaces, approvals: [], workReady: false };
  let remaining = maxSnapshotLength - JSON.stringify({ ...snapshot, workspaces: workspaces.map(item => ({ ...item, messages: [] })) }).length;
  if (remaining < 0) return;
  for (const workspace of workspaces) {
    const messages: Message[] = [];
    for (let index = workspace.messages.length - 1; index >= 0; index--) {
      const message = workspace.messages[index];
      const size = JSON.stringify(message).length + (messages.length ? 1 : 0);
      if (size > remaining) break;
      remaining -= size;
      messages.push(message);
    }
    workspace.messages = messages.reverse();
  }
  return JSON.stringify(snapshot);
}

export function readCodeSnapshot(key: string, storage: Pick<Storage, 'getItem'>): Snapshot | undefined {
  try {
    const value = storage.getItem(key);
    if (!value || value.length > maxSnapshotLength) return;
    const snapshot = JSON.parse(value) as Snapshot;
    if (snapshot.version === 1 && snapshot.workReady === false && Array.isArray(snapshot.workspaces)) return snapshot;
  } catch { /* the desktop can still open without saved history */ }
}

export function codeComposerNotice(notice: string | undefined, away: boolean, delayed: boolean, canQueue: boolean | undefined) {
  if (!away) return notice;
  if (notice && !['Your computer is offline.', 'Reconnecting to your computer…', 'Your computer is away. Messages send when it is back.'].includes(notice)) return notice;
  if (!delayed) return;
  return canQueue ? 'Your computer is away. Messages send when it is back.' : 'Reconnect to send.';
}
