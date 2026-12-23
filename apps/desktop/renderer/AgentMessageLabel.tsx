import { useSyncExternalStore } from 'react';
import { relativeMessageTime } from '../src/messageTime';
import { Bot, Check } from 'lucide-react';
import type { AgentHandoff } from '@lucidity/shared';
import { PersonButton } from './PersonButton';
import { useRenderedMentions } from './renderedMentions';
import { handoffWorkspace } from '../src/agentHandoff';
import type { Workspace } from '../src/protocol';

export function agentMessageLabel(handoff: AgentHandoff, steered = false): string {
  if (handoff.continuationOf) return 'Linked continuation';
  if (steered && handoff.kind !== 'team-request') return `Steered by ${handoff.sender}`;
  if (handoff.kind === 'team-request') return `${handoff.owner?.name ?? handoff.sender} · Approved by ${handoff.approvedBy?.name ?? 'you'}`;
  return handoff.owner ? `${handoff.owner.name}’s agent · ${handoff.sender}` : `Agent message · ${handoff.sender}`;
}

export function AgentReportLabel({ label, at }: { label: string; at?: number }) {
  return <div className="agent-handoff-label">
    <span className="agent-handoff-origin"><Bot size={14} aria-hidden="true" />
      <span>{label}{at !== undefined && <> · <MessageTime at={at} /></>}</span>
    </span>
  </div>;
}

export function AgentMessageLabel({ handoff, at, steered = false, mentionKey, workspaces = [], onOpenWorkspace }: {
  handoff: AgentHandoff; at?: number; steered?: boolean; workspaces?: Workspace[]; onOpenWorkspace?: (workspace: Workspace) => void;
  /** The message body's rendered-mentions key. */
  mentionKey?: string;
}) {
  const source = handoffWorkspace(handoff, workspaces);
  // The body shows the owner's photo at most once. When it opens by naming them, the header
  // name goes too; a later mention leaves the name here without the photo.
  const owner = useRenderedMentions(mentionKey)?.find(item => item.id === handoff.owner?.id);
  return <div className="agent-handoff-label">
    <div className="agent-handoff-identity">
    {handoff.owner && !owner?.opening ? <PersonButton person={handoff.owner} avatar={!owner} /> : null}
    <span className="agent-handoff-origin">{handoff.kind === 'team-request' ? <Check size={14} aria-hidden="true" /> : <Bot size={14} aria-hidden="true" />}
      <span>{handoff.continuationOf ? 'Linked continuation' : handoff.kind === 'team-request' ? `Approved by ${handoff.approvedBy?.name ?? 'you'}` : <>
        {steered ? 'Steered by' : handoff.owner ? 'Agent ·' : 'Agent message ·'} {source && onOpenWorkspace
          ? <button type="button" className="agent-worktree-link" title={`Open ${source.name}`} aria-label={`Open ${handoff.sender} worktree`}
              onClick={() => onOpenWorkspace(source)}>{handoff.sender}</button>
          : <span title="Source worktree unavailable">{handoff.sender}</span>}
      </>}{at !== undefined && Number.isFinite(at) && Math.abs(at) <= 8.64e15 && <> · <MessageTime at={at} /></>}</span>
    </span>
    </div>
  </div>;
}

// All visible agent timestamps share one local clock; no network polling.
const clockListeners = new Set<() => void>();
let clockTimer: ReturnType<typeof setInterval> | undefined;
const subscribeClock = (listener: () => void) => {
  clockListeners.add(listener);
  clockTimer ??= setInterval(() => clockListeners.forEach(notify => notify()), 60_000);
  return () => { clockListeners.delete(listener); if (!clockListeners.size) { clearInterval(clockTimer); clockTimer = undefined; } };
};
const minuteNow = () => Math.floor(Date.now() / 60_000) * 60_000;
function MessageTime({ at }: { at: number }) {
  const now = useSyncExternalStore(subscribeClock, minuteNow, minuteNow);
  const date = new Date(at);
  return <time className="agent-message-time" dateTime={date.toISOString()} title={date.toLocaleString()}>{relativeMessageTime(at, now)}</time>;
}
