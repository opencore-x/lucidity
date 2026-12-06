import { useId, useRef, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUp, ChevronDown, ChevronUp, File, FileImage, FileText, Hammer, Maximize2, LoaderCircle, Pause, Pencil, Play, Trash2 } from 'lucide-react';
import type { QueuedPrompt, Workspace } from '../src/protocol';
import { HeldNotice } from './HeldNotice';
import { BATCH_OFF } from './batchMode';
import { AgentMessageLabel } from './AgentMessageLabel';
import { PastedMessage } from './PastedMessage';
import { isPastedTextName } from './pastedText';
import { InlineNotice } from './InlineNotice';
import { Modal } from './ui';

type QueueAction = 'dropQueued' | 'steerQueued' | 'editQueued' | 'retryDelivery' | 'discardDelivery';

function QueueButton({ label, title = label, className = '', children, ...props }: ComponentProps<'button'> & { label: string }) {
  const tooltipId = useId();
  const [tooltip, setTooltip] = useState<{ right: number; top: number; below: boolean }>();
  const show = (element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    const below = rect.top < 100;
    setTooltip({ right: Math.max(8, Math.min(window.innerWidth - 256, window.innerWidth - rect.right)), top: below ? rect.bottom + 8 : rect.top - 8, below });
  };
  return <span className="queue-control" onMouseEnter={event => show(event.currentTarget)} onMouseLeave={() => setTooltip(undefined)}
    onFocus={event => show(event.currentTarget)} onBlur={() => setTooltip(undefined)}
    onKeyDown={event => { if (event.key === 'Escape') { setTooltip(undefined); event.stopPropagation(); } }}>
    <button {...props} type="button" className={`icon-button ${className}`} aria-label={label} aria-describedby={tooltip ? tooltipId : undefined}>{children}</button>
    {tooltip && createPortal(<div id={tooltipId} role="tooltip" className="queue-control-tooltip" data-below={tooltip.below || undefined}
      style={{ right: tooltip.right, top: tooltip.top }}>{title}</div>, document.body)}
  </span>;
}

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
      <Icon size={14} aria-hidden="true" /><span aria-hidden="true">{label}</span>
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
  const queueContentId = useId();
  const [expanded, setExpanded] = useState(true);
  const [viewed, setViewed] = useState<QueuedPrompt>();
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
    : batchMode ? 'Batch on. Turn off to finish edits, run checks and commit.' : 'Batch off. Group edits, then check and commit after the last message.';

  if (!workspace.queue.length && !viewed) return null;
  const failedDelivery = workspace.queue.some(prompt => prompt.delivery?.retryable);
  const delivery = workspace.queue.find(prompt => prompt.delivery && !prompt.delivery.retryable)?.delivery;
  const received = workspace.queue.filter(prompt => !prompt.pending && !prompt.delivery).length;
  const idle = workspace.queueChecking ? 'Updating queue…' : workspace.queuePaused ? 'Paused queue' : 'Up next';

  return <>{workspace.queue.length > 0 && <div className="queue" data-collapsed={!expanded || undefined} aria-busy={workspace.queueChecking || !!pending || changingBatch || changingPause}>
    <div className="queue-heading"><span className="queue-heading-status" role="status">
      {failedDelivery ? 'Saved message needs attention' : delivery?.transient ? <HeldNotice fallback={idle}>{delivery.label}</HeldNotice> : delivery ? delivery.label : idle}
      {received > 0 && ` · ${received}`}
    </span>
      <div className="queue-header-controls">
        <QueueButton label="Batch mode" title={batchHint} className="queue-batch-button" role="switch" aria-checked={batchMode}
          disabled={batchDisabled} onClick={() => {
            if (busy.current) return;
            busy.current = true; setChangingBatch(true);
            void onBatchMode(!batchMode).finally(() => { busy.current = false; setChangingBatch(false); });
          }}>
          {changingBatch ? <LoaderCircle size={14} className="queue-action-spinner" /> : <Hammer size={14} aria-hidden="true" />}
        </QueueButton>
        <QueueButton label={workspace.queueManuallyPaused ? 'Resume queue' : 'Pause queue'}
          title={!workspace.canPauseQueue ? 'Connect to an updated computer to pause the queue.'
            : workspace.queueManuallyPaused ? 'Resume sending queued messages.' : 'Pause the queue after the current turn.'}
          disabled={workspace.queueChecking || !workspace.canPauseQueue || !!pending || changingBatch || changingPause || workspace.queue.every(prompt => prompt.pending)}
          onClick={() => {
            if (busy.current) return;
            busy.current = true; setChangingPause(true);
            void onQueuePaused(!workspace.queueManuallyPaused).finally(() => { busy.current = false; setChangingPause(false); });
          }}>
          {changingPause ? <LoaderCircle size={14} className="queue-action-spinner" />
            : workspace.queueManuallyPaused ? <Play size={14} /> : <Pause size={14} />}
        </QueueButton>
        <QueueButton className="queue-toggle" label={expanded ? 'Hide queued messages' : 'Show queued messages'}
          title={expanded ? 'Hide queued messages' : 'Show queued messages'} aria-expanded={expanded} aria-controls={queueContentId}
          onClick={() => setExpanded(value => !value)}>
          {expanded ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronUp size={14} aria-hidden="true" />}
        </QueueButton>
      </div>
    </div>
    <div className="queue-messages" id={queueContentId} hidden={!expanded}>
    {workspace.queue.map(prompt => <div className={`queue-message${prompt.agentHandoff ? ' agent-handoff' : ''}`} aria-busy={(prompt.pending && !prompt.delivery?.retryable) || pending?.id === prompt.id}
      data-pending={pending?.id === prompt.id || undefined} key={prompt.id}>
      <div className="queue-message-content">{prompt.agentHandoff && <AgentMessageLabel at={prompt.at} handoff={prompt.agentHandoff} workspaces={workspaces} onOpenWorkspace={onOpenWorkspace} />}
        {(prompt.delivery?.retryable || prompt.delivery?.removable) && <InlineNotice className="message-delivery" text={prompt.delivery.label}
          actions={<>
            {prompt.delivery.retryable && <button disabled={!!pending || !workspace.writable} title="Retry sending this message." onClick={() => void run('retryDelivery', prompt.id)}>Try again</button>}
            <button disabled={!!pending} title="Remove this saved message from this device." onClick={() => void run('discardDelivery', prompt.id)}>Remove</button>
          </>} />}
        <div className="queue-message-preview"><QueueAttachments prompt={prompt} />
        {prompt.fileNames?.some(isPastedTextName) && ['Please read the attached files.', 'Please read my full message in the attached text file.'].includes(prompt.text) ? null : prompt.text}
        {prompt.agentHandoff?.kind !== 'team-request' && prompt.fileNames?.map((name, index) => isPastedTextName(name) ? <PastedMessage key={`${prompt.id}:${index}`}
          workspaceId={workspace.id} requestId={prompt.id} index={index} name={name} compact /> : null)}
      </div></div>
      <div className="queue-actions">
        <span className="queue-edit">
          {prompt.agentHandoff ? <QueueButton label="View full agent message" title="Read the full agent message."
            onClick={() => setViewed(prompt)}><Maximize2 size={14} /></QueueButton> : <QueueButton label="Edit queued message"
            title={prompt.replyTo ? 'Cancel this message and tag the original again to keep its reference.' : editBlocked ? 'Send or clear your draft before editing a queued message.'
              : !workspace.canEditQueued ? 'Connect to an updated paired computer to edit queued messages.' : 'Move this message into the composer to edit.'}
            disabled={workspace.queueChecking || prompt.pending || !!prompt.replyTo || !!pending || changingBatch || changingPause || prompt.text === BATCH_OFF || !workspace.writable || !workspace.canEditQueued || editBlocked}
            onClick={() => void run('editQueued', prompt.id)}>
            {pending?.id === prompt.id && pending.action === 'editQueued'
              ? <LoaderCircle size={14} className="queue-action-spinner" /> : <Pencil size={14} />}
          </QueueButton>}
        </span>
        <span className="queue-remove">
          <QueueButton label="Remove queued message" title="Remove this message from the queue." disabled={workspace.queueChecking || prompt.pending || !!pending || changingBatch || changingPause || !workspace.writable}
            onClick={() => void run('dropQueued', prompt.id)}>
            {pending?.id === prompt.id && pending.action === 'dropQueued'
              ? <LoaderCircle size={14} className="queue-action-spinner" /> : <Trash2 size={14} />}
          </QueueButton>
        </span>
        <span className="queue-send">
          <QueueButton label="Send to current turn" title={prompt.agentHandoff?.continuationOf ? 'Linked continuations run as a separate turn.' : prompt.agentHandoff?.kind === 'team-request' ? 'Approved requests run as a separate turn.' : prompt.replyTo ? 'This message will run as a separate turn with its tagged message.' : prompt.pending ? 'Waiting for the computer to receive this message.' : steerHint}
            disabled={workspace.queueChecking || !!prompt.agentHandoff?.continuationOf || prompt.agentHandoff?.kind === 'team-request' || !!prompt.replyTo || prompt.pending || !!pending || changingBatch || changingPause || prompt.text === BATCH_OFF || !workspace.writable || !workspace.canSteerQueued || !!workspace.reviewRequestId}
            onClick={() => void run('steerQueued', prompt.id)}>
            {pending?.id === prompt.id && pending.action === 'steerQueued'
              ? <LoaderCircle size={14} className="queue-action-spinner" /> : <ArrowUp size={14} />}
          </QueueButton>
        </span>
      </div>
    </div>)}
    </div>
  </div>}
    {viewed?.agentHandoff && createPortal(<Modal title="Agent message" className="queued-agent-message" onClose={() => setViewed(undefined)}>
      <AgentMessageLabel at={viewed.at} handoff={viewed.agentHandoff} />
      <div className="queued-agent-message-text">{viewed.agentHandoff.message}</div>
      <QueueAttachments prompt={viewed} />
    </Modal>, document.body)}
  </>;
}
