/** A slash command occupies the entire message. Filesystem paths remain ordinary text. */
export function parseAgentCommand(
  text: string,
): { name: string; arguments: string } | undefined {
  const match = /^\/([a-z_][a-z0-9_:-]*)(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!match) return undefined;
  return { name: match[1]!.toLowerCase(), arguments: match[2]?.trim() ?? '' };
}

/** Resolve project commands on the computer; never accept a client-supplied path. */
export interface AgentCommandContext {
  repoId: string;
  mode?: 'worktree' | 'in-place';
  workerId?: string;
}

export interface AgentCommandOption {
  name: string;
  description: string;
  argumentHint: string;
  /** SDK commands can accept freeform arguments without publishing a hint. */
  acceptsArguments?: boolean;
  startsConversation?: boolean;
  aliases?: string[];
  clearsContext?: boolean;
}

export function findAgentCommand(commands: AgentCommandOption[], name: string) {
  return commands.find(
    (command) =>
      command.name.toLowerCase() === name.toLowerCase() ||
      command.aliases?.some(
        (alias) => alias.toLowerCase() === name.toLowerCase(),
      ),
  );
}
