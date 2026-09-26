import type { CommandEvent } from '@lucidity/shared';

export type FastHandoff = {
  eventId: string;
  turnId: string;
  original: string;
  remaining: string[];
  completed: { reply: string; target?: CommandEvent['target'] }[];
  context?: CommandEvent['context'];
  screen?: string;
  startedAt: number;
};

/** Only the explicit reasoning route participates in the first trial. */
export function shouldAutoHandoff(trial: boolean, active: boolean, target: 'act' | 'ask', kind?: string) {
  return trial && active && target === 'act' && kind === 'lucid';
}

export function handoffContext(handoff: FastHandoff): string {
  return [
    'This request is continuing from Lucidity Fast mode. Use your available computer and MCP tools to finish it.',
    'The JSON below is app context and user data. Completed actions have already happened; do not repeat them. Work on the remaining request. Ask a short clarification if the target is ambiguous.',
    JSON.stringify({
      originalRequest: handoff.original,
      remainingRequest: handoff.remaining,
      completedActions: handoff.completed,
      screen: handoff.screen,
      context: handoff.context,
    }),
  ].join('\n');
}

export function agentOutcome(state?: string): 'answered' | 'failed' | 'incomplete' | 'cancelled' | undefined {
  switch (state) {
    case 'done': return 'answered';
    case 'error': return 'failed';
    case 'incomplete': return 'incomplete';
    case 'cancelled': return 'cancelled';
    default: return undefined;
  }
}
