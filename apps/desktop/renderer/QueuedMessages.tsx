import { useRef, useState } from 'react';
import { ArrowUp, LoaderCircle, Pencil, Trash2 } from 'lucide-react';
import type { Workspace } from '../src/protocol';
import { IconButton } from './ui';

type QueueAction = 'dropQueued' | 'steerQueued' | 'editQueued';

export function QueuedMessages({ workspace, onAction, editBlocked }: {
  workspace: Workspace;
  editBlocked?: boolean;
  onAction: (action: QueueAction, promptId: string) => Promise<void>;
}) {
  const busy = useRef(false);
  const [pending, setPending] = useState<{ id: string; action: QueueAction }>();
  const run = async (action: QueueAction, id: string) => {
    if (busy.current) return;
    busy.current = true;
    setPending({ id, action });
    try { await onAction(action, id); }
    finally { busy.current = false; setPending(undefined); }
  };
  const steerHint = !workspace.writable ? 'Use on this device to send to the current turn.'
    : workspace.queuePaused || workspace.reviewRequestId ? 'Send a new message to continue after the interruption.'
    : !workspace.canSteerQueued ? 'Steering needs a running turn and support from your paired computer.'
    : 'Send to current turn';

  return <div className="queue" aria-busy={!!pending}>
    <div className="queue-heading"><span>{workspace.queuePaused ? 'Paused queue' : 'Up next'} · {workspace.queue.length}</span></div>
    {workspace.queue.map(prompt => <div className="queue-message" aria-busy={prompt.pending || pending?.id === prompt.id}
      data-pending={pending?.id === prompt.id || undefined} key={prompt.id}>
      <span>{prompt.text}{!!prompt.imageCount && <small>{prompt.text ? " · " : ""}{prompt.imageCount} {prompt.imageCount === 1 ? "image" : "images"}</small>}</span>
      <div className="queue-actions">
        <span className="queue-edit">
          <IconButton label="Edit queued message"
            title={editBlocked ? 'Send or clear your draft before editing a queued message.'
              : !workspace.canEditQueued ? 'Connect to an updated paired computer to edit queued messages.' : 'Edit queued message'}
            disabled={!!pending || !workspace.writable || !workspace.canEditQueued || editBlocked}
            onClick={() => void run('editQueued', prompt.id)}>
            {pending?.id === prompt.id && pending.action === 'editQueued'
              ? <LoaderCircle size={15} className="queue-action-spinner" /> : <Pencil size={15} />}
          </IconButton>
        </span>
        <span className="queue-remove">
          <IconButton label="Remove queued message" disabled={prompt.pending || !!pending || !workspace.writable}
            onClick={() => void run('dropQueued', prompt.id)}>
            {pending?.id === prompt.id && pending.action === 'dropQueued'
              ? <LoaderCircle size={15} className="queue-action-spinner" /> : <Trash2 size={15} />}
          </IconButton>
        </span>
        <span className="queue-send">
          <IconButton label="Send to current turn" title={prompt.pending ? 'Waiting for the computer to receive this message.' : steerHint}
            disabled={prompt.pending || !!pending || !workspace.writable || !workspace.canSteerQueued || workspace.queuePaused || !!workspace.reviewRequestId}
            onClick={() => void run('steerQueued', prompt.id)}>
            {pending?.id === prompt.id && pending.action === 'steerQueued'
              ? <LoaderCircle size={15} className="queue-action-spinner" /> : <ArrowUp size={15} />}
          </IconButton>
        </span>
      </div>
    </div>)}
  </div>;
}
