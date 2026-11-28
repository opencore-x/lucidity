type Endpoint = 'automations' | 'worktrees' | 'agents' | 'attachments/import';
type Code = 'LOCAL_TIMEOUT' | 'LOCAL_CONNECTION_REFUSED' | 'LOCAL_ACCESS_DENIED' | 'LOCAL_TRANSPORT_ERROR' | 'LOCAL_INVALID_RESPONSE' | 'LOCAL_SERVER_ERROR';

function recovery(endpoint: Endpoint, input: unknown): { outcome: 'read_failed' | 'unknown'; guidance: string; operationId?: string } {
  const body = input as { action?: string; kind?: string; requestId?: string; id?: string; workerId?: string; update?: { mutationId?: string } } | undefined;
  const readOnly = endpoint === 'automations' ? body?.kind === 'getAutomations'
    : endpoint === 'worktrees' ? ['list', 'plan-context', 'summary-context'].includes(body?.action ?? '')
    : endpoint === 'agents' && ['list', 'read', 'await', 'images', 'models'].includes(body?.action ?? '');
  if (readOnly) return { outcome: 'read_failed' as const, guidance: 'Retry this read. This error does not establish that the daemon stopped.' };
  const candidate = endpoint === 'worktrees' && body?.action === 'update-plan' ? body.update?.mutationId
    : endpoint === 'agents' ? body?.requestId
    : endpoint === 'worktrees' && body?.action === 'create' ? body.workerId : body?.id;
  const operationId = typeof candidate === 'string' && /^[a-f0-9-]{36}$/i.test(candidate) ? candidate : undefined;
  const guidance = endpoint === 'worktrees' && body?.action === 'update-plan'
    ? 'Read get_worktree_plan to reconcile. If retrying, reuse the same mutationId and identical payload; do not create a new mutation.'
    : endpoint === 'agents' && body?.action === 'send'
      ? 'Read read_agent_message with the same request_id before retrying. Reuse that ID and identical payload; do not send a new request.'
      : endpoint === 'worktrees' && ['create', 'archive', 'delete'].includes(body?.action ?? '')
        ? 'Read get_worktrees to inspect the saved receipt before retrying. Reuse the same operation ID and identical payload.'
        : endpoint === 'automations' ? 'Read get_automations or get_automation_run before retrying; do not repeat an uncertain mutation blindly.'
          : endpoint === 'attachments/import' ? 'Check the chat for the attachment before attaching again.'
            : 'Read the saved state before retrying. Do not assume this write failed.';
  return { outcome: 'unknown' as const, ...(operationId ? { operationId } : {}), guidance };
}

export class LocalDaemonRequestError extends Error {
  readonly details;
  constructor(code: Code, message: string, endpoint: Endpoint, body: unknown) {
    const state = recovery(endpoint, body);
    super(`${message} ${state.outcome === 'unknown' ? 'The operation may have completed; its outcome is unknown. ' : ''}${state.guidance}${state.operationId ? ` Operation ID: ${state.operationId}.` : ''}`);
    this.name = 'LocalDaemonRequestError';
    this.details = { code, endpoint, ...state };
  }
}

export function localTransportError(error: unknown, endpoint: Endpoint, body: unknown) {
  const failure = error as { name?: string; code?: string; cause?: { code?: string } } | null;
  const code = failure?.cause?.code ?? failure?.code;
  if (failure?.name === 'TimeoutError' || failure?.name === 'AbortError' || ['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code ?? ''))
    return new LocalDaemonRequestError('LOCAL_TIMEOUT', 'Timed out waiting for the local Lucidity tool endpoint.', endpoint, body);
  if (code === 'ECONNREFUSED')
    return new LocalDaemonRequestError('LOCAL_CONNECTION_REFUSED', 'The local Lucidity tool endpoint refused the connection. It may be restarting or this client may have a stale connection.', endpoint, body);
  if (code === 'EPERM' || code === 'EACCES')
    return new LocalDaemonRequestError('LOCAL_ACCESS_DENIED', 'This client was denied access to the local Lucidity tool endpoint. Check its sandbox or connection permissions; this is not evidence of daemon shutdown.', endpoint, body);
  return new LocalDaemonRequestError('LOCAL_TRANSPORT_ERROR', 'The connection to the local Lucidity tool endpoint failed before a complete response was received.', endpoint, body);
}

/** Keep machine-readable uncertainty alongside the human-readable tool error. */
export function localDaemonToolError(error: unknown) {
  return { isError: true,
    content: [{ type: 'text' as const, text: error instanceof Error ? error.message : 'Local Lucidity request failed.' }],
    ...(error instanceof LocalDaemonRequestError ? { structuredContent: { error: error.details } } : {}),
  };
}
