import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUp, ChevronDown, ChevronUp, File, FileImage, FileText, LoaderCircle, Pause, Pencil, Play, Trash2 } from 'lucide-react';
import type { QueuedPrompt, Workspace } from '../src/protocol';
import { IconButton } from './ui';
import { BATCH_OFF } from './batchMode';
import { AgentMessageLabel } from './AgentMessageLabel';
import { PastedMessage } from './PastedMessage';
import { isPastedTextName } from './pastedText';
import { InlineNotice } from './InlineNotice';

type QueueAction = 'dropQueued' | 'steerQueued' | 'editQueued' | 'retryDelivery' | 'discardDelivery';

function QueueAttachments({ prompt }: { prompt: QueuedPrompt }) {
  const fileNames = prompt.fileNames?.filter(name => !isPastedTextName(name));
  const pdfs = fileNames?.filter(name => /\.pdf$/i.test(name)).length ?? 0;
  const groups = [
    { Icon: FileImage, count: prompt.imageCount ?? 0, singular: 'image', plural: 'images' },
    { Icon: FileText, count: pdfs, singular: 'PDF', plural: 'PDFs' },
    { Icon: File, count: (fileNames?.length ?? 0) - pdfs, singular: 'file', plural: 'files' },
  ].filter(group => group.count > 0);
  if (!groups.length) return null;
  return <span className="queue-attachments">{groups.map(({ Icon, count, singular, plural }) => {
    const label = `${count} ${count === 1 ? singular : plural}`;
    return <span key={singular} role="img" aria-label={label} title={label}>
      <Icon size={15} aria-hidden="true" /><span aria-hidden="true">{label}</span>
    </span>;
  })}</span>;
}

export function QueuedMessages({ workspace, workspaces, onOpenWorkspace, onAction, editBlocked, batchMode, onBatchMode, onQueuePaused }: {
  workspace: Workspace;
  workspaces?: Workspace[];
  onOpenWorkspace?: (workspace: Workspace) => void;
  batchMode: boolean;
  onQueuePaused: (paused: boolean) => Promise<void>;
  onBatchMode: (enabled: boolean) => Promise<void>;
  editBlocked?: boolean;
  onAction: (action: QueueAction, promptId: string) => Promise<void>;
}) {
  const tooltipId = useId();
  const queueContentId = useId();
  const [expanded, setExpanded] = useState(true);
  const [tooltip, setTooltip] = useState<{ left: number; top: number }>();
  const showTooltip = (element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    setTooltip({ left: Math.max(8, Math.min(window.innerWidth - 288, rect.right - 280)), top: rect.top - 8 });
  };
  const busy = useRef(false);
  const [changingPause, setChangingPause] = useState(false);
  const [changingBatch, setChangingBatch] = useState(false);
  const [pending, setPending] = useState<{ id: string; action: QueueAction }>();
  const run = async (action: QueueAction, id: string) => {
    if (busy.current) return;
    busy.current = true;
    setPending({ id, action });
    try { await onAction(action, id); }
    finally { busy.current = false; setPending(undefined); }
  };
  const steerShortcut = typeof window !== 'undefined' && window.lucidityCode?.platform === 'darwin' ? '⌘ Enter' : 'Ctrl+Enter';
  const steerHint = !workspace.writable ? 'Wait for this workspace to reconnect before sending.'
    : workspace.queueBlocked || workspace.reviewRequestId ? 'Send a new message to continue after the interruption.'
    : !workspace.canSteerQueued ? 'Steering needs a running turn and support from your paired computer.'
    : workspace.queueManuallyPaused ? 'Send this message to the current turn. The queue stays paused.'
    : `Send to current turn · ${steerShortcut} in the composer`;

  const finishingBatch = workspace.queue.some(prompt => prompt.text === BATCH_OFF);
  const batchDisabled = workspace.queueChecking || !!pending || changingBatch || changingPause || finishingBatch || !workspace.canSend || !workspace.writable
    || workspace.queuePaused || !!workspace.reviewRequestId
    || (!batchMode && (workspace.hasActiveTurn ? !workspace.canSteerQueued : workspace.queue.length > 0));
  const batchHint = finishingBatch ? 'Validation and focused commits are queued after your edits.'
    : !workspace.writable ? 'Wait for this workspace to reconnect before changing batch mode.'
    : !workspace.queueStatusAvailable ? 'Update Lucidity on your computer to use queue-based batching.'
    : !batchMode && workspace.hasActiveTurn && !workspace.canSteerQueued ? 'Wait for this turn to finish before changing batch mode on this computer.'
    : 'Groups queued edits together. The last queued message runs checks and commits the combined changes.';

  if (!workspace.queue.length) return null;
  const delivery = workspace.queue.find(prompt => prompt.delivery && !prompt.delivery.retryable)?.delivery;
  const received = workspace.queue.filter(prompt => !prompt.pending && !prompt.delivery).length;

  return <div className="queue" data-collapsed={!expanded || undefined} aria-busy={workspace.queueChecking || !!pending || changingBatch || changingPause}>
    <div className="queue-heading"><span className="queue-heading-status" role="status">
      {delivery ? delivery.label : workspace.queueChecking ? 'Updating queue…' : workspace.queuePaused ? 'Paused queue' : 'Up next'}
      {received > 0 && ` · ${received}`}
    </span>
      <div className="queue-header-controls">
        <span className="queue-batch-control"
          onMouseEnter={event => showTooltip(event.currentTarget)} onMouseLeave={() => setTooltip(undefined)}
          onFocus={event => showTooltip(event.currentTarget)} onBlur={() => setTooltip(undefined)}
          onKeyDown={event => { if (event.key === 'Escape') setTooltip(undefined); }}>
          <span>Batch</span>
          <button type="button" className="queue-batch-switch" role="switch" aria-label="Batch mode" aria-checked={batchMode}
            disabled={batchDisabled} aria-describedby={tooltip ? tooltipId : undefined} onClick={() => {
              if (busy.current) return;
              busy.current = true; setChangingBatch(true);
              void onBatchMode(!batchMode).finally(() => { busy.current = false; setChangingBatch(false); });
            }}><span /></button>
        </span>
        <IconButton label={workspace.queueManuallyPaused ? 'Resume queue' : 'Pause queue'}
          title={!workspace.canPauseQueue ? 'Connect to an updated computer to pause the queue.'
            : workspace.queueManuallyPaused ? 'Resume automatic sending of queued messages.' : 'Pause queued messages. The current turn will finish.'}
          disabled={workspace.queueChecking || !workspace.canPauseQueue || !!pending || changingBatch || changingPause || workspace.queue.every(prompt => prompt.pending)}
          onClick={() => {
            if (busy.current) return;
            busy.current = true; setChangingPause(true);
            void onQueuePaused(!workspace.queueManuallyPaused).finally(() => { busy.current = false; setChangingPause(false); });
          }}>
          {changingPause ? <LoaderCircle size={15} className="queue-action-spinner" />
            : workspace.queueManuallyPaused ? <Play size={15} /> : <Pause size={15} />}
        </IconButton>
        <button type="button" className="icon-button queue-toggle" aria-label={expanded ? 'Hide queued messages' : 'Show queued messages'}
          title={expanded ? 'Hide queued messages' : 'Show queued messages'} aria-expanded={expanded} aria-controls={queueContentId}
          onClick={() => setExpanded(value => !value)}>
          {expanded ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronUp size={15} aria-hidden="true" />}
        </button>
      </div>
      {tooltip && createPortal(<div id={tooltipId} role="tooltip" className="queue-batch-tooltip" style={tooltip}>{batchHint}</div>, document.body)}
    </div>
    <div className="queue-messages" id={queueContentId} hidden={!expanded}>
    {workspace.queue.map(prompt => <div className={`queue-message${prompt.agentHandoff ? ' agent-handoff' : ''}`} aria-busy={prompt.pending || pending?.id === prompt.id}
      data-pending={pending?.id === prompt.id || undefined} key={prompt.id}>
      <div className="queue-message-content">{prompt.agentHandoff && <AgentMessageLabel handoff={prompt.agentHandoff} workspaces={workspaces} onOpenWorkspace={onOpenWorkspace} />}
        {prompt.delivery?.retryable && <InlineNotice className="message-delivery" text={prompt.delivery.label}
          actions={<>
            <button disabled={!!pending || !workspace.writable} onClick={() => void run('retryDelivery', prompt.id)}>Try again</button>
            <button disabled={!!pending || !workspace.writable} onClick={() => void run('discardDelivery', prompt.id)}>Remove</button>
          </>} />}
        <div className="queue-message-preview"><QueueAttachments prompt={prompt} />
        {prompt.fileNames?.some(isPastedTextName) && ['Please read the attached files.', 'Please read my full message in the attached text file.'].includes(prompt.text) ? null : prompt.text}
        {prompt.agentHandoff?.kind !== 'team-request' && prompt.fileNames?.map((name, index) => isPastedTextName(name) ? <PastedMessage key={`${prompt.id}:${index}`}
          workspaceId={workspace.id} requestId={prompt.id} index={index} name={name} compact /> : null)}
      </div></div>
      <div className="queue-actions">
        <span className="queue-edit">
          <IconButton label="Edit queued message"
            title={prompt.agentHandoff?.kind === 'team-request' ? 'This exact prompt was approved. Cancel it to request a change.' : prompt.replyTo ? 'Cancel this message and tag the original again to keep its reference.' : editBlocked ? 'Send or clear your draft before editing a queued message.'
              : !workspace.canEditQueued ? 'Connect to an updated paired computer to edit queued messages.' : 'Edit queued message'}
            disabled={workspace.queueChecking || prompt.pending || prompt.agentHandoff?.kind === 'team-request' || !!prompt.replyTo || !!pending || changingBatch || changingPause || prompt.text === BATCH_OFF || !workspace.writable || !workspace.canEditQueued || editBlocked}
            onClick={() => void run('editQueued', prompt.id)}>
            {pending?.id === prompt.id && pending.action === 'editQueued'
              ? <LoaderCircle size={15} className="queue-action-spinner" /> : <Pencil size={15} />}
          </IconButton>
        </span>
        <span className="queue-remove">
          <IconButton label="Remove queued message" disabled={workspace.queueChecking || prompt.pending || !!pending || changingBatch || changingPause || !workspace.writable}
            onClick={() => void run('dropQueued', prompt.id)}>
            {pending?.id === prompt.id && pending.action === 'dropQueued'
              ? <LoaderCircle size={15} className="queue-action-spinner" /> : <Trash2 size={15} />}
          </IconButton>
        </span>
        <span className="queue-send">
          <IconButton label="Send to current turn" title={prompt.agentHandoff?.kind === 'team-request' ? 'Approved requests run as a separate turn.' : prompt.replyTo ? 'This message will run as a separate turn with its tagged message.' : prompt.pending ? 'Waiting for the computer to receive this message.' : steerHint}
            disabled={workspace.queueChecking || prompt.agentHandoff?.kind === 'team-request' || !!prompt.replyTo || prompt.pending || !!pending || changingBatch || changingPause || prompt.text === BATCH_OFF || !workspace.writable || !workspace.canSteerQueued || !!workspace.reviewRequestId}
            onClick={() => void run('steerQueued', prompt.id)}>
            {pending?.id === prompt.id && pending.action === 'steerQueued'
              ? <LoaderCircle size={15} className="queue-action-spinner" /> : <ArrowUp size={15} />}
          </IconButton>
        </span>
      </div>
    </div>)}
    </div>
  </div>;
}
