import { findAgentCommand, parseAgentCommand, type AgentCommandOption } from '@lucidity/shared';

/** Keep failed/unsupported command drafts editable; never submit them as model prompts. */
export function commandDraftProblem(
  text: string,
  state: {
    enabled: boolean;
    sessionId?: string;
    busy: boolean;
    images: number;
    commands: AgentCommandOption[];
    loading: boolean;
    error?: string;
  }
): string | undefined {
  const command = parseAgentCommand(text);
  if (!command && text !== '/') return;
  if (!state.enabled) return 'Open a conversation to use commands.';
  if (!state.sessionId) return 'Start a conversation before using commands.';
  if (state.busy) return 'Wait for the current response to finish before sending a command.';
  if (state.images) return 'Send commands without image attachments.';
  if (state.error) return state.error;
  if (state.loading) return 'Commands are still loading. Try again in a moment.';
  if (!command) return 'Choose a command from the + menu, or type its full name.';
  const supported = findAgentCommand(state.commands, command.name);
  if (!supported)
    return `/${command.name} is not available for this conversation. Open Commands in the + menu to see available commands.`;
  if (command.arguments && !supported.argumentHint)
    return `/${supported.name} does not accept arguments.`;
}
