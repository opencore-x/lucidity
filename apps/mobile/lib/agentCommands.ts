import { findAgentCommand, parseAgentCommand, type AgentCommandOption } from '@lucidity/shared';

/** Suggest only the leading command token; leave paths and command arguments alone. */
export function agentCommandHints(text: string, commands: AgentCommandOption[]) {
  const match = /^\s*\/([a-z0-9_:-]*)$/i.exec(text);
  if (!match) return null;
  const prefix = match[1]!.toLowerCase();
  return commands
    .flatMap((command) => {
      const names = [command.name, ...(command.aliases ?? [])];
      const name = names.find((name) => name.toLowerCase().startsWith(prefix));
      return name ? [{ ...command, name, aliases: names.filter((alias) => alias !== name) }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function agentCommandCompletion(name: string, commands: AgentCommandOption[]) {
  const command = findAgentCommand(commands, name);
  const completion = command && [command.name, ...(command.aliases ?? [])]
    .find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return `/${completion ?? name}${command?.argumentHint ? ' ' : ''}`;
}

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
  if (!state.sessionId && !(command && findAgentCommand(state.commands, command.name)?.startsConversation)) return 'Start a conversation before using commands.';
  if (state.busy) return 'Wait for the current response to finish before sending a command.';
  if (state.images) return 'Send commands without image attachments.';
  if (state.error) return state.error;
  if (state.loading) return 'Commands are still loading. Try again in a moment.';
  if (!command) return 'Choose a command from the suggestions, or type its full name.';
  const supported = findAgentCommand(state.commands, command.name);
  if (!supported)
    return `/${command.name} is not available for this conversation. Type / to see available commands.`;
  if (command.arguments && !supported.argumentHint && !supported.acceptsArguments)
    return `/${supported.name} does not accept arguments.`;
}
