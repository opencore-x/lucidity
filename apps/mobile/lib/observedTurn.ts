import { applyTurnTiming, providerFailureFromFrame } from '@lucidity/shared';
import { compactDiff } from './diffChanges';
import { withArtifact, withAttachment, withDecisions, type HarnessStreamEvent } from '@lucidity/shared';
import type { AskMessage } from '@/hooks/useLucidAsk';

/** Unidentified output waits for canonical history instead of entering the wrong chat. */
export function observeChatTurn(messages: AskMessage[], event: HarnessStreamEvent, seq?: number,
  scope?: { kind: string }): AskMessage[] {
  return scope?.kind === 'ask' ? observeTurn(messages, event, seq) : messages;
}

/** Passive output is history, never a new prompt or a resumable local conversation. */
export function observeTurn(
  messages: AskMessage[],
  event: HarnessStreamEvent,
  seq?: number
): AskMessage[] {
  if (event.type === 'accepted' && event.attachments?.length) {
    const id = `observed-user-${event.requestId}`;
    const previous = messages.find(message => message.id === id);
    if (seq && previous?.lastSeq && seq <= previous.lastSeq) return messages;
    const message: AskMessage = {
      ...previous, id, role: 'user', text: previous?.text ?? '', state: 'done',
      requestId: event.requestId, observed: true, lastSeq: seq ?? previous?.lastSeq,
      attachments: event.attachments.reduce(withAttachment, previous?.attachments ?? []),
    };
    return previous ? messages.map(current => current.id === id ? message : current) : [...messages, message];
  }
  if (
    ![
      'queue_state',
      'compaction',
      'delta',
      'session',
      'tool_call',
      'artifact', 'attachment', 'decisions',
      'done',
      'error',
      'cancelled',
      'approval_request',
      'approval_resolved',
      'code_result',
    ].includes(event.type)
  )
    return messages;
  const id = `observed-${event.requestId}`;
  const previous = messages.find((message) => message.id === id);
  if (!previous && ['error', 'cancelled', 'approval_resolved'].includes(event.type))
    return messages;
  if (seq && previous?.lastSeq && seq <= previous.lastSeq) return messages;
  let message: AskMessage = {
    ...previous,
    id,
    role: 'lucid',
    text: previous?.text ?? '',
    state: previous?.state ?? 'streaming',
    observed: true,
    requestId: event.requestId,
    lastSeq: seq ?? previous?.lastSeq,
    note: 'Work started on another device. This view does not resend it.',
  };
  message = applyTurnTiming(message, event);
  if (event.type === 'queue_state') {
    message.state = event.state === 'running' ? 'streaming' : 'queued';
    message.separateTurn = event.separateTurn;
    message.jobWait = event.backgroundWait ? event.message : undefined;
  }
  if (event.type === 'compaction') message.compacting = event.phase === 'start';
  if (['done', 'error', 'cancelled'].includes(event.type)) message.compacting = false;
  if (event.type === 'delta') message.text += event.text;
  if (event.type === 'attachment') message.attachments = withAttachment(message.attachments, event.attachment);
  if (event.type === 'decisions') message.decisions = withDecisions(message.decisions, event.set);
  if (event.type === 'artifact') message.artifacts = withArtifact(message.artifacts, event.artifact);
  if (event.type === 'done')
    message = { ...message, text: event.text || message.text, state: 'done', approvals: undefined };
  if (event.type === 'error')
    message = { ...message, state: 'error', note: event.message, errorCode: event.code, failure: providerFailureFromFrame(event), approvals: undefined };
  if (event.type === 'cancelled')
    message = { ...message, state: 'cancelled', approvals: undefined };
  if (event.type === 'code_result')
    message = compactDiff({ ...message, diff: event.diff, branch: event.branch, ...(event.changes ? { changes: event.changes } : {}) });
  if (event.type === 'approval_request')
    message.approvals = [
      ...(message.approvals ?? []).filter((approval) => approval.id !== event.id),
      {
        id: event.id,
        requestId: event.requestId,
        toolName: event.toolName,
        toolInput: event.toolInput,
        cwd: event.cwd,
      },
    ];
  if (event.type === 'approval_resolved')
    message.approvals = message.approvals?.filter((approval) => approval.id !== event.id);
  return previous
    ? messages.map((current) => (current.id === id ? message : current))
    : [...messages, message];
}
